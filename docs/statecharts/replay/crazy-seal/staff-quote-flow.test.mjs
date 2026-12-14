// The sales rep's phone-call flow (Wave 1, brief 1) against Crazy Seal's real quote code, with the
// quote-checkout replay's fakes: a fake database, a fake Shopify whose invoices the test pays
// (pay()), the order reaching the store copy with link_quote_order in JavaScript (orderArrives()),
// Gmail recording each email, and a clock the test moves. Nothing reaches a real system.
//
// A rep takes a call, builds and sends the quote (createAdminQuote with send), the customer pays the
// pay link, the order lands on the quote (ordered) and in the store copy (Orders), and the customer
// gets one order confirmation with the tracking and warranty links. Also: what goes without a pay
// link, Resend, Edit before checkout, the customer search, Your day.
// Run with: node --import ./quote-checkout.register.mjs --test staff-quote-flow.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { advance, CATALOG, HOUR, liveDrafts, newDb, newShop, orderArrives, pay } from './quote-checkout.fakes.mjs'

process.env.NEXT_PUBLIC_SITE_URL = 'https://crazyseal.com'

const { createAdminQuote } = await import('@/lib/quotes/admin-create')
const { updateStaffQuote, sendStaffQuote } = await import('@/lib/quotes/staff-edit')
const { runQuoteFollowups } = await import('@/lib/quotes/followups')
const { resendQuoteLink, overrideQuotePrice, createQuoteCheckout, linkQuoteOrder } = await import('@/lib/quotes/admin-actions')
const { confirmQuoteOrders } = await import('@/lib/quotes/confirmation')
const { createQuote } = await import('@/lib/quotes/create')
const { getQuote } = await import('@/lib/quotes/data')
const { searchQuoteCustomers } = await import('@/lib/quotes/customer-search')
const { getMyDay } = await import('@/lib/quotes/my-day')
const { editSaved, editSavedNote, quoteSendState } = await import('@/lib/quotes/send-state')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')
const { DEFAULT_PERMISSIONS } = await import('@/lib/portal/admin/sections')

const AMBER = { id: '44444444-4444-4444-8444-444444444444', name: 'Amber', staff_email: 'amber@crazyseal.com', is_active: true }
const MIKE = { id: '55555555-5555-4555-8555-555555555555', name: 'Mike', staff_email: 'mike@crazyseal.com', is_active: true }
const REP_ADMIN = { email: 'amber@crazyseal.com', name: 'Amber Zep', role: 'sales_rep', via: 'staff' }
// 300 sq ft over an existing roof: about $1,265 at the 10% live offer, free shipping, a phone needed.
const ROOF = { application: 'commercial', installMethod: 'over-existing', sqft: 300, rvLengthFt: null, seamsFt: 0, color: 'White' }
const CALLER = { name: 'Dana Lopez', email: 'dana@example.com', phone: '205-555-0100', company: 'Lopez Storage' }

function setup({ admin = REP_ADMIN, rep = AMBER } = {}) {
  const db = newDb()
  db.tables.sales_reps.push(AMBER, MIKE)
  db.tables.leads = []
  db.tables.staff = [{ id: 'staff-amber', email: 'amber@crazyseal.com', name: 'Amber Zep', role: 'sales_rep', is_active: true }]
  globalThis.__cs = { db, shop: newShop(), mail: [], admin, rep, viewer: null, after: [] }
  clearAdminCache()
  return db
}
const db = () => globalThis.__cs.db
const mail = () => globalThis.__cs.mail
const events = (kind) => db().tables.quote_events.filter((e) => e.kind === kind)
const draftOf = (url) => globalThis.__cs.shop.drafts.find((d) => d.invoiceUrl === url)
async function runAfter() {
  const tasks = globalThis.__cs.after.splice(0)
  for (const task of tasks) await task()
}
const call = (extra = {}) => createAdminQuote({ audience: 'public', inputs: ROOF, ...CALLER, send: true, ...extra })

test('a rep takes a call: the quote is sent with its price lock and a pay link, the paid order lands on it, and the customer gets one confirmation', async () => {
  setup()
  const made = await call()
  assert.equal(made.ok, true, made.error)
  assert.equal(made.sent.emailed, true)
  assert.match(made.sent.payUrl, /^https:\/\/crazyseal\.myshopify\.com\/invoices\/draft-1$/)
  assert.equal(made.link, `https://crazyseal.com/quote/${db().tables.quotes[0].token}/`, 'the link to copy is the buyer’s quote page')

  const quote = await getQuote(made.id)
  assert.equal(quote.status, 'checkout', 'its pay link is open')
  assert.equal(quote.rep_id, AMBER.id, 'the rep who built it owns it')
  assert.equal(quote.source, 'admin')
  assert.equal(db().tables.leads.length, 1, 'a customer quote is also a lead')

  // The draft: the quote's own prices, tagged so the order counts for Amber (Sales reps reads the tags).
  const draft = draftOf(made.sent.payUrl)
  assert.deepEqual(draft.input.tags, ['quote', quote.number, 'Amber', 'Commercial'])
  assert.deepEqual(
    draft.input.lineItems.map((l) => [l.variantId, l.quantity, l.priceOverride.amount]),
    quote.lines.map((l) => [l.variant_id, l.quantity, l.unit_price.toFixed(2)]),
  )
  assert.deepEqual(draft.input.customAttributes, [{ key: 'cs_quote', value: quote.id }, { key: 'cs_quote_rev', value: String(quote.revision) }])

  // The email: to the caller, the price lock first, the materials, the pay link and the quote page, replies to Amber.
  assert.equal(mail().length, 1)
  const sent = mail()[0]
  assert.equal(sent.to, 'dana@example.com')
  assert.equal(sent.replyTo, 'amber@crazyseal.com')
  assert.match(sent.subject, /^Your Crazy Seal quote Q-\d+: \$1,\d{3}\.\d{2}, price locked until Dec 4$/)
  assert.match(sent.html, /72-hour price lock/)
  assert.match(sent.html, /is locked until December 4 at/)
  assert.match(sent.html, /Pay by then to keep this price/)
  assert.ok(sent.html.includes(made.sent.payUrl), 'the pay link')
  assert.ok(sent.html.includes(made.link), 'the quote page')
  assert.match(sent.html, /Amber from Crazy Seal put it together for you/)
  const [line] = events('sent')
  assert.equal(line.data.to, 'dana@example.com')
  assert.equal(line.data.pay_link, true)

  // Sent, not opened, not ordered: the staff page's status.
  assert.equal(quoteSendState(quote, db().tables.quote_events).status, 'sent')

  // The customer pays; the order reaches the store copy (webhook): the quote is ordered with it.
  advance(2 * HOUR)
  const order = pay(draft.id)
  orderArrives(order)
  const ordered = await getQuote(made.id)
  assert.equal(ordered.status, 'ordered')
  assert.equal(ordered.shopify_order_id, order.id)
  assert.equal(db().tables.shopify_orders.length, 1, 'and it’s in the store copy that Orders lists')

  // The webhook's after(): the confirmation, once.
  assert.equal(await confirmQuoteOrders({ orderIds: [order.id] }), 1)
  assert.equal(mail().length, 2)
  const confirmation = mail()[1]
  assert.equal(confirmation.to, 'dana@example.com')
  assert.equal(confirmation.subject, `Thank you! Your Crazy Seal order ${order.name} is confirmed`)
  assert.ok(confirmation.html.includes(`https://crazyseal.myshopify.com/orders/status/${order.id.split('/').pop()}`), 'the tracking link (Shopify’s order status page)')
  assert.ok(confirmation.html.includes('https://crazyseal.com/warranty/#warranty-form'), 'the warranty registration link')
  assert.ok(confirmation.html.includes(`<strong>${order.name}</strong>`), 'with the order number the warranty form asks for')
  assert.match(confirmation.html, /Your order may arrive in more than one box, on different days\./)
  assert.equal(events('order_confirmation').length, 1)
  assert.equal(quoteSendState(await getQuote(made.id), db().tables.quote_events).status, 'ordered')

  // Another webhook for the same order, the catch-up job, a staff page: no second email.
  assert.equal(await confirmQuoteOrders({ orderIds: [order.id] }), 0)
  assert.equal(await confirmQuoteOrders(), 0)
  assert.equal(mail().length, 2)
})

test('the confirmation is only for quotes staff handled, paid lately: never a website quote the buyer paid on their own, an old order, or a backfill', async () => {
  setup()
  // A website quote whose checkout the buyer opened and paid on their own: no confirmation (Shopify's receipt only).
  const site = await createQuote({ audience: 'public', source: 'builder', inputs: ROOF, buyer: { name: 'Pat', email: 'pat@example.com', phone: '2055550111' } }, 'Pat')
  Object.assign(db().tables.quotes.find((r) => r.id === site.id), { ship_to: { street: '9 Elm St', city: 'Mobile', state: 'AL', zip: '36602' }, missing: [] })
  const { createCheckout } = await import('@/lib/quotes/checkout')
  const checkout = await createCheckout(await getQuote(site.id), { actor: 'Pat' })
  assert.equal(checkout.ok, true, checkout.ok ? '' : checkout.error)
  orderArrives(pay(draftOf(checkout.url).id))
  // A sent quote paid long ago (a Shopify history backfill would write its order again).
  const old = await call({ email: 'old@example.com' })
  orderArrives(pay(draftOf(old.sent.payUrl).id))
  db().tables.quotes.find((q) => q.id === old.id).ordered_at = new Date(Date.now() - 10 * 24 * HOUR).toISOString()
  const before = mail().length
  assert.equal(await confirmQuoteOrders(), 0)
  assert.equal(mail().length, before)
})

test('no pay link goes when it can’t be paid yet, and the email says how to order instead', async () => {
  setup()
  // $1,265 needs a phone number before checkout (capture_phone_at), as on the website.
  const made = await call({ phone: '' })
  assert.equal(made.ok, true, made.error)
  assert.equal(made.sent.payUrl, null)
  assert.match(made.sent.noPayLink, /phone number/)
  assert.equal(liveDrafts().length, 0, 'no invoice in Shopify')
  assert.match(mail()[0].html, /call your Crazy Seal sales rep/)
  assert.ok(!/Pay now/.test(mail()[0].html))
  assert.equal(events('sent')[0].data.pay_link, false)

  // Edit before checkout: the phone is added and it's sent again, now with a pay link.
  const q = await getQuote(made.id)
  const edited = await updateStaffQuote(made.id, { fromRevision: q.revision, ...CALLER, inputs: ROOF, send: true })
  assert.equal(edited.ok, true, edited.error)
  assert.equal(liveDrafts().length, 1)
  assert.match(mail().at(-1).html, /Pay now/)
})

test('a kit the store couldn’t price all of goes out without a pay link, so nobody pays for half a kit', async () => {
  setup()
  const patch = CATALOG['crazy-patch']
  delete CATALOG['crazy-patch']
  try {
    const made = await call({ inputs: { ...ROOF, seamsFt: 40 } })
    assert.equal(made.ok, true, made.error)
    const q = await getQuote(made.id)
    assert.equal(q.handoff, 'no_access', 'the quote went to staff')
    assert.equal(made.sent.payUrl, null)
    assert.match(made.sent.noPayLink, /no price for some of the materials/)
    assert.equal(liveDrafts().length, 0)
  } finally {
    CATALOG['crazy-patch'] = patch
  }
  // A checkout Shopify refused (the same handoff) can still be sent with a pay link once it works.
  globalThis.__cs.shop.refuse = 'Shopify is down'
  const refused = await call({ email: 'retry@example.com' })
  assert.equal(refused.sent.payUrl, null)
  assert.equal((await getQuote(refused.id)).handoff, 'no_access')
  globalThis.__cs.shop.refuse = null
  const retried = await resendQuoteLink(refused.id)
  assert.equal(retried.ok, true, retried.error)
  assert.equal(liveDrafts().length, 1, 'the retry opened the pay link')
})

test('a staff price is saved with the first price, and a sales rep can’t go past their limit', async () => {
  setup()
  db().tables.pricing_settings[0].rep_max_discount_pct = 15
  const over = await call({ staffPrice: { discountPct: '20', freight: '', reason: 'matched a competitor' } })
  assert.equal(over.ok, false)
  assert.match(over.error, /up to 15%/)
  assert.equal(db().tables.quotes.length, 0, 'nothing saved')

  const ok = await call({ staffPrice: { discountPct: '15', freight: '', reason: 'matched a competitor' } })
  assert.equal(ok.ok, true, ok.error)
  const q = await getQuote(ok.id)
  assert.equal(q.discount_pct, 15)
  assert.equal(q.price_override.discountPct, 15)
  assert.equal(q.price_override.reason, 'matched a competitor')
  assert.equal(q.price_override.by, 'amber@crazyseal.com')
  assert.equal(q.revision, 1, 'one price, made with the staff price')
  assert.match(events('created')[0].summary, /Staff price: 15% off\. matched a competitor/)

  const noReason = await call({ staffPrice: { discountPct: '5', freight: '', reason: '' } })
  assert.equal(noReason.ok, false)
  assert.match(noReason.error, /Say why/)
})

test('Resend reuses the open pay link; Edit closes it first and sends a new one, so the old one can’t be paid', async () => {
  setup()
  const made = await call()
  const first = made.sent.payUrl
  const resent = await resendQuoteLink(made.id)
  assert.equal(resent.ok, true, resent.error)
  assert.equal(globalThis.__cs.shop.drafts.length, 1, 'no second draft')
  assert.ok(mail().at(-1).html.includes(first))
  assert.equal(events('sent').length, 2)

  const q = await getQuote(made.id)
  const edited = await updateStaffQuote(made.id, { fromRevision: q.revision, ...CALLER, email: 'dana.lopez@example.com', inputs: { ...ROOF, sqft: 400 }, send: true })
  assert.equal(edited.ok, true, edited.error)
  const after = await getQuote(made.id)
  assert.equal(after.email, 'dana.lopez@example.com')
  assert.equal(after.revision, 2)
  assert.equal(after.inputs.sqft, 400)
  assert.ok(after.total > q.total)
  assert.equal(liveDrafts().length, 1, 'only the new invoice can be paid')
  assert.throws(() => pay(draftOf(first).id), /no longer exists/)
  const latest = mail().at(-1)
  assert.equal(latest.to, 'dana.lopez@example.com')
  assert.ok(latest.html.includes(after.invoice_url))
  assert.match(events('note').map((e) => e.summary).join('\n'), /Email changed from dana@example\.com to dana\.lopez@example\.com/)

  // An edit made on an older revision is refused.
  const stale = await updateStaffQuote(made.id, { fromRevision: 1, ...CALLER, inputs: ROOF })
  assert.equal(stale.ok, false)
  assert.match(stale.error, /changed since you opened it/)

  // Once paid, it can't be edited.
  orderArrives(pay(draftOf(after.invoice_url).id))
  const paid = await updateStaffQuote(made.id, { fromRevision: after.revision, ...CALLER, inputs: ROOF })
  assert.equal(paid.ok, false)
  assert.match(paid.error, /paid/)
})

test('a contractor called in: their price, their account tag, and no pay link when they’re on terms', async () => {
  setup({ admin: { email: 'lee@crazyseal.com', name: 'Lee', role: 'admin', via: 'staff' }, rep: null })
  const card = { id: randomUUID(), company: 'Roof Pros', first_name: 'Casey', last_name: 'Ray', email: 'casey@roofpros.example', phone: '3035550100', zip: '80022', payment_terms: 'card', pricing_tier_id: null, rep_id: MIKE.id, shopify_customer_ids: [] }
  const terms = { ...card, id: randomUUID(), company: 'Terms Co', email: 'terms@example.com', payment_terms: 'terms' }
  db().tables.contractors.push(card, terms)

  const a = await createAdminQuote({ audience: 'contractor', contractorId: card.id, inputs: ROOF, name: 'Casey Ray', email: card.email, phone: card.phone, send: true })
  assert.equal(a.ok, true, a.error)
  const qa = await getQuote(a.id)
  assert.equal(qa.rep_id, MIKE.id, 'not a rep: the contractor’s own rep keeps it')
  assert.deepEqual(draftOf(a.sent.payUrl).input.tags, ['quote', qa.number, 'Mike', 'Dealer'])

  const b = await createAdminQuote({ audience: 'contractor', contractorId: terms.id, inputs: ROOF, name: 'Casey Ray', email: terms.email, phone: terms.phone, send: true })
  assert.equal(b.ok, true, b.error)
  assert.equal(b.sent.payUrl, null)
  assert.match(b.sent.noPayLink, /payment terms/)
  assert.match(mail().at(-1).html, /Crazy Seal will invoice you for this order/)
})

test('an admin’s own price change still goes out with Resend (Price override closes the old pay link)', async () => {
  setup()
  const made = await call()
  const override = await overrideQuotePrice(made.id, { discountPct: '12', freight: '', reason: 'loyal customer' })
  assert.equal(override.ok, true, override.error)
  assert.equal(liveDrafts().length, 0, 'the old invoice is closed')
  const resent = await resendQuoteLink(made.id)
  assert.equal(resent.ok, true, resent.error)
  assert.equal(liveDrafts().length, 1, 'a new one goes with the resend')
  const q = await getQuote(made.id)
  assert.equal(q.discount_pct, 12)
  assert.ok(mail().at(-1).html.includes(q.invoice_url))
})

test('the customer search finds Shopify customers, contractors and past quotes, merged by email, and a rep sees only quotes they can open', async () => {
  setup()
  db().tables.shopify_customers = [
    { shopify_id: 'gid://shopify/Customer/1', legacy_resource_id: '1', display_name: 'Dana Lopez', first_name: 'Dana', last_name: 'Lopez', email: 'dana@example.com', phone: '+12055550100', number_of_orders: 3, amount_spent: 2140, is_dealer: false, is_commercial: false, tags: [], deleted_at: null, default_address: { address1: '1 Main St', city: 'Tampa', provinceCode: 'FL', zip: '33601', company: 'Lopez Storage' }, payload: {} },
    { shopify_id: 'gid://shopify/Customer/2', legacy_resource_id: '2', display_name: 'Someone Else', email: 'else@example.com', phone: null, number_of_orders: 0, amount_spent: 0, is_dealer: false, is_commercial: false, tags: [], deleted_at: null, payload: {} },
  ]
  db().tables.contractors.push({ id: randomUUID(), company: 'Lopez Roofing', first_name: 'Rita', last_name: 'Lopez', email: 'rita@lopezroofing.com', phone: '(813) 555-0142', city: 'Tampa', state: 'FL', rep_id: AMBER.id })
  await call()
  // Mike's quote for another Lopez: Amber can't open it, so she doesn't find it.
  globalThis.__cs.rep = MIKE
  await call({ name: 'Leo Lopez', email: 'leo@example.com', phone: '2055550199' })
  globalThis.__cs.rep = AMBER

  const hits = await searchQuoteCustomers('lopez', { customers: true, repId: AMBER.id })
  assert.deepEqual(hits.map((h) => h.name).sort(), ['Dana Lopez', 'Rita Lopez'])
  const dana = hits.find((h) => h.name === 'Dana Lopez')
  assert.equal(dana.customer.orders, 3, 'from Shopify')
  assert.equal(dana.quotes.count, 1, 'and her quote, as one result')
  assert.equal(dana.shipTo.street, '1 Main St', 'her Shopify address fills the ship-to')
  assert.equal(hits.find((h) => h.name === 'Rita Lopez').contractor.mine, true)

  // A phone number, however it's typed; and without the Customers section, no Shopify customers.
  assert.deepEqual((await searchQuoteCustomers('813 555 0142', { customers: true, repId: AMBER.id })).map((h) => h.name), ['Rita Lopez'])
  const noCustomers = await searchQuoteCustomers('dana', { customers: false, repId: AMBER.id })
  assert.equal(noCustomers[0].customer, null)
  assert.equal(noCustomers[0].quotes.count, 1)
  // Another role sees every quote.
  assert.ok((await searchQuoteCustomers('leo', { customers: true, repId: undefined })).some((h) => h.name === 'Leo Lopez'))
  assert.equal((await searchQuoteCustomers('leo', { customers: true, repId: AMBER.id })).length, 0)
})

test('Your day lists a rep’s quotes expiring soon, waiting and ordered, and their leads (by owner after 058, by their quotes before)', async () => {
  setup()
  const waiting = await call()
  const soon = await call({ email: 'soon@example.com' })
  const paid = await call({ email: 'paid@example.com' })
  orderArrives(pay(draftOf(paid.sent.payUrl).id))
  db().tables.quotes.find((q) => q.id === soon.id).expires_at = new Date(Date.now() + 5 * HOUR).toISOString()

  // Before migration 058: leads.owner_staff_id doesn't exist, so the leads of her quotes.
  db().hooks.before.push(({ table, op, query }) => {
    // The owner query is the one with an or() (its open statuses); the fallback reads leads by id.
    if (table === 'leads' && op === 'select' && query.logic?.length && db().missingOwner) query.failWith = { code: '42703', message: 'column leads.owner_staff_id does not exist' }
  })
  db().missingOwner = true
  let day = await getMyDay(REP_ADMIN, AMBER.id)
  assert.deepEqual(day.expiring.map((q) => q.id), [soon.id])
  assert.deepEqual(day.open.map((q) => q.id), [waiting.id])
  assert.deepEqual(day.ordered.map((q) => q.id), [paid.id])
  assert.equal(day.leadsBy, 'quotes')
  assert.equal(day.leads.length, 3, 'the open leads behind her three quotes')

  // After 058: the leads she owns.
  db().missingOwner = false
  for (const l of db().tables.leads) l.owner_staff_id = null
  db().tables.leads[0].owner_staff_id = 'staff-amber'
  db().tables.leads[0].status = 'contacted'
  day = await getMyDay(REP_ADMIN, AMBER.id)
  assert.equal(day.leadsBy, 'owner')
  assert.deepEqual(day.leads.map((l) => l.id), [db().tables.leads[0].id])
})

test('a Sales rep starts on the Dashboard (once Your day), and only the sections of their day are ticked by default', () => {
  // Plus the four the user gave reps on 2026-12-10, with full access (main 899ad77).
  // And Support (Crazy Curtis, tickets), which every role has (ALWAYS_ON, wave1/3).
  assert.deepEqual([...DEFAULT_PERMISSIONS.sales_rep], ['today', 'orders', 'customers', 'leads', 'sales_reps', 'quotes', 'view_as', 'contractors', 'applications', 'warranties', 'projects', 'help'])
  for (const hidden of ['products', 'history', 'discounts', 'abandoned', 'pricing', 'portal_accounts', 'accelerator']) assert.ok(!DEFAULT_PERMISSIONS.sales_rep.includes(hidden), hidden)
  // Since 2026-12-10 the Dashboard is everyone's start page: the first section for every role, Staff included.
  assert.equal(DEFAULT_PERMISSIONS.admin[0], 'today')
  assert.ok(DEFAULT_PERMISSIONS.admin.includes('overview'), 'Overview stays, for the numbers')
  assert.equal(DEFAULT_PERMISSIONS.staff[0], 'today')
  assert.equal(DEFAULT_PERMISSIONS.developer[0], 'today')
})

test('a staff page sends a confirmation a missed webhook held up, after its response', async () => {
  setup()
  const made = await call()
  const order = pay(draftOf(made.sent.payUrl).id)
  orderArrives(order)
  const { confirmOrdersSoon } = await import('@/lib/quotes/confirmation')
  confirmOrdersSoon()
  assert.equal(mail().length, 1, 'nothing before the response')
  await runAfter()
  assert.equal(mail().length, 2)
  assert.match(mail()[1].subject, /is confirmed$/)
})

test('an ended lock is never sent as it is: Resend refuses, Reprice and send prices it again first', async () => {
  setup()
  const made = await call()
  const before = mail().length
  advance(73 * HOUR)
  const resent = await resendQuoteLink(made.id)
  assert.equal(resent.ok, false)
  assert.match(resent.error, /price lock has ended/)
  const sent = await sendStaffQuote(made.id)
  assert.equal(sent.ok, false)
  assert.match(sent.error, /Reprice and send/)
  assert.equal(mail().length, before, 'nothing promised a lock that ran out')

  const again = await sendStaffQuote(made.id, { reprice: true })
  assert.equal(again.ok, true, again.error)
  const q = await getQuote(made.id)
  assert.equal(q.revision, 2, 'priced again')
  assert.ok(Date.parse(q.expires_at) > Date.now(), 'with a new lock')
  assert.equal(liveDrafts().length, 1, 'the old invoice closed, the new one open')
  assert.equal(again.payUrl, q.invoice_url)
  assert.match(mail().at(-1).subject, /price locked until Dec 7$/)

  // Edit's Save and send on an ended lock, with only the buyer's details changed, prices it again too.
  advance(73 * HOUR)
  const latest = await getQuote(made.id)
  const edited = await updateStaffQuote(made.id, { fromRevision: latest.revision, ...CALLER, phone: '205-555-0111', inputs: ROOF, send: true })
  assert.equal(edited.ok, true, edited.error)
  assert.equal(edited.sent, true)
  assert.equal((await getQuote(made.id)).revision, 3)
})

test('a Sales rep can edit a quote that keeps the bigger discount an Admin approved, but not raise it', async () => {
  setup({ admin: { email: 'lee@crazyseal.com', name: 'Lee', role: 'admin', via: 'staff' } })
  db().tables.pricing_settings[0].rep_max_discount_pct = 15
  const made = await call({ staffPrice: { discountPct: '25', freight: '', reason: 'Approved by Lee' } })
  assert.equal(made.ok, true, made.error)
  globalThis.__cs.admin = REP_ADMIN
  const q = await getQuote(made.id)
  const ship = { street: '1 Main St', city: 'Tampa', state: 'FL', zip: '33601' }
  const kept = await updateStaffQuote(made.id, { fromRevision: q.revision, ...CALLER, inputs: ROOF, shipTo: ship, staffPrice: { discountPct: '25', freight: '', reason: 'Approved by Lee' } })
  assert.equal(kept.ok, true, kept.ok ? '' : kept.error)
  const after = await getQuote(made.id)
  assert.equal(after.discount_pct, 25)
  assert.equal(after.price_override.by, 'lee@crazyseal.com', 'still Lee’s approval')
  const raised = await updateStaffQuote(made.id, { fromRevision: after.revision, ...CALLER, inputs: ROOF, shipTo: ship, staffPrice: { discountPct: '26', freight: '', reason: 'more' } })
  assert.equal(raised.ok, false)
  assert.match(raised.error, /up to 15%/)
  // Only what a rep could always do: Price override never let them set freight beside a discount
  // over their limit, or lower it to another one still over it.
  const freighted = await updateStaffQuote(made.id, { fromRevision: after.revision, ...CALLER, inputs: ROOF, shipTo: ship, staffPrice: { discountPct: '25', freight: '150', reason: 'Approved by Lee' } })
  assert.equal(freighted.ok, false)
  assert.match(freighted.error, /To change the freight .*ask an Admin/)
  const lowered = await updateStaffQuote(made.id, { fromRevision: after.revision, ...CALLER, inputs: ROOF, shipTo: ship, staffPrice: { discountPct: '20', freight: '', reason: 'less' } })
  assert.equal(lowered.ok, false)
  assert.match(lowered.error, /up to 15%/)
  const withinLimit = await updateStaffQuote(made.id, { fromRevision: after.revision, ...CALLER, inputs: ROOF, shipTo: ship, staffPrice: { discountPct: '15', freight: '150', reason: 'Within my limit' } })
  assert.equal(withinLimit.ok, true, withinLimit.ok ? '' : withinLimit.error)
  assert.equal((await getQuote(made.id)).price_override.by, REP_ADMIN.email, 'now the rep’s own price')
})

test('a notes-only edit keeps the price, its lock and the customer’s pay link', async () => {
  setup()
  const made = await call()
  const q = await getQuote(made.id)
  const edited = await updateStaffQuote(made.id, { fromRevision: q.revision, ...CALLER, inputs: ROOF, notes: 'Gate code 1234' })
  assert.equal(edited.ok, true, edited.error)
  const after = await getQuote(made.id)
  assert.equal(after.notes, 'Gate code 1234')
  assert.equal(after.revision, q.revision, 'no new price')
  assert.equal(after.expires_at, q.expires_at, 'the same lock')
  assert.equal(after.invoice_url, q.invoice_url, 'the pay link they have still works')
  assert.equal(liveDrafts().length, 1)
})

test('follow-ups leave alone a staff quote nobody sent, and still remind a website quote', async () => {
  setup()
  const quiet = await call({ send: false, email: 'quiet@example.com' })
  assert.equal(quiet.ok, true, quiet.error)
  const site = await createQuote({ audience: 'public', source: 'builder', inputs: ROOF, buyer: { name: 'Pat', email: 'pat@example.com', phone: '2055550111' } }, 'Pat')
  for (const id of [quiet.id, site.id]) db().tables.quotes.find((r) => r.id === id).expires_at = new Date(Date.now() + 5 * HOUR).toISOString()
  const before = mail().length
  const run = await runQuoteFollowups()
  assert.equal(run.reminders, 1)
  assert.ok(run.skipped >= 1)
  const sentTo = mail().slice(before).map((m) => m.to)
  assert.deepEqual(sentTo, ['pat@example.com'])
})

test('the confirmation waits for its tracking link, and goes without it after a day', async () => {
  setup()
  const made = await call()
  orderArrives(pay(draftOf(made.sent.payUrl).id))
  globalThis.__cs.shop.noStatusPage = true
  const before = mail().length
  assert.equal(await confirmQuoteOrders(), 0, 'waits for the link')
  assert.equal(mail().length, before)
  advance(25 * HOUR)
  assert.equal(await confirmQuoteOrders(), 1)
  assert.match(mail().at(-1).html, /We’ll email your tracking numbers as soon as your order ships/)
  assert.ok(mail().at(-1).html.includes('https://crazyseal.com/warranty/#warranty-form'))
})

// With a signing secret (as in production), the confirmation's button opens our own order page and
// Shopify's order status page is the second link under it (the user's decision, 2026-12-14).
test('with the order page signed, the confirmation links our order page first and Shopify’s order status page second', async () => {
  process.env.ORDER_PAGE_SECRET = 'replay-order-page-secret'
  try {
    const { verifyOrderPageToken } = await import('@/lib/orders/links')
    setup()
    const made = await call()
    const order = pay(draftOf(made.sent.payUrl).id)
    orderArrives(order)
    assert.equal(await confirmQuoteOrders({ orderIds: [order.id] }), 1)
    const html = mail().at(-1).html
    const number = order.id.split('/').pop()
    const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'))
    const ours = new URL(hrefs[0])
    assert.equal(`${ours.origin}${ours.pathname}`, `https://crazyseal.com/order-status/${number}/`, 'the button is our order page')
    assert.ok(verifyOrderPageToken(number, ours.searchParams.get('t')), 'signed for this order')
    assert.match(html, /<a href="https:\/\/crazyseal\.com\/order-status\/\d+\/\?t=[^"]+"[^>]*>Track your order<\/a>/, 'it’s the Track your order button')
    assert.equal(hrefs[1], `https://crazyseal.myshopify.com/orders/status/${number}`, 'Shopify’s order status page comes second')
    assert.match(html, /You can also see your order on <a [^>]+>Shopify’s order status page<\/a>\./)
    assert.equal(hrefs[2], 'https://crazyseal.com/warranty/#warranty-form')
    const [line] = events('order_confirmation')
    assert.equal(line.data.order_page, true)
    assert.equal(line.data.shopify_status_page, true)
    assert.match(line.summary, /tracking links \(our order page and Shopify’s\)/)

    // Shopify doesn't answer: it waits for both links as it waited before, then goes with our page alone.
    setup()
    const later = await call()
    const second = pay(draftOf(later.sent.payUrl).id)
    orderArrives(second)
    globalThis.__cs.shop.noStatusPage = true
    assert.equal(await confirmQuoteOrders(), 0, 'waits for Shopify’s page')
    advance(25 * HOUR)
    assert.equal(await confirmQuoteOrders(), 1)
    const alone = mail().at(-1).html
    assert.ok(alone.includes(`https://crazyseal.com/order-status/${second.id.split('/').pop()}/?t=`), 'our order page')
    assert.doesNotMatch(alone, /Shopify’s order status page/)
    assert.doesNotMatch(alone, /We’ll email your tracking numbers/)
  } finally {
    delete process.env.ORDER_PAGE_SECRET
  }
})

test('a contractor’s own portal quote is emailed again as it always was, with no new Shopify draft', async () => {
  setup({ admin: { email: 'lee@crazyseal.com', name: 'Lee', role: 'admin', via: 'staff' }, rep: null })
  const c = { id: randomUUID(), company: 'Roof Pros', email: 'casey@roofpros.example', phone: '3035550100', zip: '80022', payment_terms: 'card', pricing_tier_id: null, rep_id: null, shopify_customer_ids: [] }
  db().tables.contractors.push(c)
  const q = await createQuote({ audience: 'contractor', source: 'portal', inputs: ROOF, buyer: { name: 'Casey', email: c.email, phone: c.phone }, contractor: c }, 'Casey')
  const r = await resendQuoteLink(q.id)
  assert.equal(r.ok, true, r.ok ? '' : r.error)
  assert.equal(globalThis.__cs.shop.drafts.length, 0, 'no checkout opened for them')
  assert.equal(events('reminder').at(-1).data.manual, true)
  assert.equal(events('sent').length, 0)
  const edit = await updateStaffQuote(q.id, { fromRevision: q.revision, name: 'Casey', email: c.email, inputs: ROOF })
  assert.equal(edit.ok, false, 'they change it in their portal')
})

test('a pay link the rep texted by hand still brings the order confirmation (the email failed, or it was saved without sending)', async () => {
  setup()
  // Made in the staff builder (its 'created' line says so), never emailed.
  const made = await call({ send: false })
  const { createQuoteCheckout } = await import('@/lib/quotes/admin-actions')
  const opened = await createQuoteCheckout(made.id)
  assert.equal(opened.ok, true, opened.ok ? '' : opened.error)
  const q = await getQuote(made.id)
  orderArrives(pay(draftOf(q.invoice_url).id))
  assert.equal(events('sent').length, 0, 'never emailed')
  assert.equal(await confirmQuoteOrders(), 1)
  assert.match(mail().at(-1).subject, /is confirmed$/)
})

test('the kept Admin price: only as it is, so new freight or a changed roof needs an Admin', async () => {
  setup({ admin: { email: 'lee@crazyseal.com', name: 'Lee', role: 'admin', via: 'staff' } })
  db().tables.pricing_settings[0].rep_max_discount_pct = 15
  const made = await call({ staffPrice: { discountPct: '25', freight: '150', reason: 'Approved by Lee' } })
  globalThis.__cs.admin = REP_ADMIN
  let q = await getQuote(made.id)
  // A rep could never set freight beside a discount over their limit (Price override), so they still can't.
  const freight = await updateStaffQuote(made.id, { fromRevision: q.revision, ...CALLER, inputs: ROOF, staffPrice: { discountPct: '25', freight: '200', reason: 'Approved by Lee' } })
  assert.equal(freight.ok, false)
  assert.match(freight.error, /To change the freight .*ask an Admin/)
  const same = await updateStaffQuote(made.id, { fromRevision: q.revision, ...CALLER, inputs: ROOF, notes: 'Call first', staffPrice: { discountPct: '25', freight: '150', reason: 'Approved by Lee' } })
  assert.equal(same.ok, true, same.ok ? '' : same.error)
  q = await getQuote(made.id)
  assert.equal(q.price_override.freight, 150)
  assert.equal(q.discount_pct, 25)
  const bigger = await updateStaffQuote(made.id, { fromRevision: q.revision, ...CALLER, inputs: { ...ROOF, sqft: 3000 }, staffPrice: { discountPct: '25', freight: '150', reason: 'Approved by Lee' } })
  assert.equal(bigger.ok, false)
  assert.match(bigger.error, /approve it again/)
  assert.equal((await getQuote(made.id)).inputs.sqft, 300, 'nothing changed')
})

test('follow-ups read past any number of unsent staff quotes to the website quotes behind them', async () => {
  setup()
  db().tables.pricing_settings[0].reminder_hours = 0
  const soon = new Date(Date.now() - 2 * HOUR).toISOString()
  for (let i = 0; i < 230; i++) {
    db().tables.quotes.push({ ...structuredClone(db().tables.quotes[0] ?? {}), id: randomUUID(), number: `Q-U${i}`, token: randomUUID().replace(/-/g, ''), audience: 'public', source: 'admin', status: 'open', handoff: null, reoffered_at: null, expires_at: new Date(Date.now() - 3 * HOUR - i * 1000).toISOString(), inputs: ROOF, lines: [], email: `u${i}@example.com`, name: 'Unsent' })
  }
  const site = await createQuote({ audience: 'public', source: 'builder', inputs: ROOF, buyer: { name: 'Pat', email: 'pat@example.com', phone: '2055550111' } }, 'Pat')
  db().tables.quotes.find((r) => r.id === site.id).expires_at = soon
  const run = await runQuoteFollowups()
  assert.equal(run.offers, 1, 'the website quote is offered again')
  assert.ok(run.skipped >= 230)
  assert.ok(mail().some((m) => m.to === 'pat@example.com'))
})

test('a rep who sends a website quote takes it: it is theirs, and its order is tagged for them', async () => {
  setup()
  const site = await createQuote({ audience: 'public', source: 'builder', inputs: { ...ROOF, application: 'residential' }, buyer: { name: 'Pat', email: 'pat@example.com', phone: '2055550111' } }, 'Pat')
  assert.equal(site.rep_id, null)
  const r = await sendStaffQuote(site.id)
  assert.equal(r.ok, true, r.ok ? '' : r.error)
  const q = await getQuote(site.id)
  assert.equal(q.rep_id, AMBER.id)
  assert.deepEqual(draftOf(q.invoice_url).input.tags, ['quote', q.number, 'Amber', 'Residential'])
  assert.match(events('note').map((e) => e.summary).join('\n'), /took this quote/)
})

test('after an Edit, the quote page says what changed and what to press: a new price with or without an old pay link, new details, or notes only', async () => {
  setup()
  const ship = { street: '1 Main St', city: 'Tampa', state: 'FL', zip: '33601' }
  const note = (r, send = false) => editSavedNote(editSaved(r, send), { email: 'x@example.com', revision: 2, everSent: false })
  // Saved without sending: no pay link yet, so a new price closes none.
  const quiet = await call({ send: false })
  let q = await getQuote(quiet.id)
  assert.equal(q.shopify_draft_order_id, null)
  const repriced = await updateStaffQuote(quiet.id, { fromRevision: q.revision, ...CALLER, inputs: { ...ROOF, sqft: 400 }, shipTo: ship })
  assert.equal(repriced.ok, true, repriced.ok ? '' : repriced.error)
  assert.equal(repriced.priceChanged, true)
  assert.equal(repriced.payLinkClosed, false)
  assert.equal(editSaved(repriced, false), 'repriced')
  assert.match(note(repriced).text, /Press Send to customer so they have it/)
  // Sent with a pay link: a new price closes it.
  const sent = await call({ email: 'sent@example.com' })
  q = await getQuote(sent.id)
  const closed = await updateStaffQuote(sent.id, { fromRevision: q.revision, ...CALLER, email: 'sent@example.com', inputs: { ...ROOF, sqft: 400 }, shipTo: ship })
  assert.equal(editSaved(closed, false), 'repriced_closed')
  assert.match(note(closed).text, /old pay link no longer works/)
  assert.equal(liveDrafts().filter((d) => d.id === q.shopify_draft_order_id).length, 0, 'its draft is gone')
  // New details on a quote with an open pay link: it carried the old details, so it closes.
  q = await getQuote(sent.id)
  await sendStaffQuote(sent.id)
  q = await getQuote(sent.id)
  assert.ok(q.shopify_draft_order_id)
  const details = await updateStaffQuote(sent.id, { fromRevision: q.revision, ...CALLER, email: 'sent@example.com', phone: '205-555-0199', inputs: { ...ROOF, sqft: 400 }, shipTo: ship })
  assert.equal(details.detailsChanged, true)
  assert.equal(details.priceChanged, false)
  assert.equal(editSaved(details, false), 'saved')
  // Notes only: nothing they pay for.
  q = await getQuote(sent.id)
  const words = await updateStaffQuote(sent.id, { fromRevision: q.revision, ...CALLER, email: 'sent@example.com', phone: '205-555-0199', inputs: { ...ROOF, sqft: 400 }, shipTo: ship, notes: 'Call after 3' })
  assert.equal(editSaved(words, false), 'saved_kept')
  assert.equal(editSaved({ ...words, sent: true }, true), 'sent')
  assert.equal(editSaved({ ...words, sent: false }, true), 'send_failed')
  assert.equal(editSavedNote('nonsense', { email: 'x', revision: 1, everSent: true }), null)
})

test('a rep who sends a website quote the buyer already opened checkout on tags that same pay link for them', async () => {
  setup()
  const site = await createQuote({ audience: 'public', source: 'builder', inputs: { ...ROOF, application: 'residential' }, buyer: { name: 'Pat', email: 'pat@example.com', phone: '2055550111' } }, 'Pat')
  db().tables.quotes.find((r) => r.id === site.id).ship_to = { street: '9 Elm St', city: 'Mobile', state: 'AL', zip: '36602' }
  db().tables.quotes.find((r) => r.id === site.id).missing = []
  const { createCheckout } = await import('@/lib/quotes/checkout')
  const opened = await createCheckout(await getQuote(site.id), { actor: 'Pat' })
  assert.equal(opened.ok, true, opened.ok ? '' : opened.error)
  const draftId = (await getQuote(site.id)).shopify_draft_order_id
  assert.deepEqual(globalThis.__cs.shop.drafts.find((d) => d.id === draftId).input.tags, ['quote', site.number], 'the buyer’s own checkout: no rep yet')
  const r = await sendStaffQuote(site.id)
  assert.equal(r.ok, true, r.ok ? '' : r.error)
  const q = await getQuote(site.id)
  assert.equal(q.shopify_draft_order_id, draftId, 'the same pay link, reused')
  assert.deepEqual(globalThis.__cs.shop.drafts.find((d) => d.id === draftId).input.tags, ['quote', site.number, 'Amber', 'Residential'])
  assert.equal(events('note').find((e) => e.data?.taken).data.draft_tagged, true)
})

test('a website quote a rep took, paid through the pay link they texted when the email failed, still gets its confirmation', async () => {
  setup()
  const site = await createQuote({ audience: 'public', source: 'builder', inputs: ROOF, buyer: { name: 'Pat', email: 'pat@example.com', phone: '2055550111' } }, 'Pat')
  db().tables.quotes.find((r) => r.id === site.id).ship_to = { street: '9 Elm St', city: 'Mobile', state: 'AL', zip: '36602' }
  db().tables.quotes.find((r) => r.id === site.id).missing = []
  globalThis.__cs.mailDown = true
  const r = await sendStaffQuote(site.id)
  assert.equal(r.ok, false, 'the email didn’t go')
  assert.ok(r.payUrl, 'but the rep has the pay link to text')
  globalThis.__cs.mailDown = false
  assert.equal(events('sent').length, 0)
  orderArrives(pay(draftOf(r.payUrl).id))
  assert.equal((await getQuote(site.id)).status, 'ordered')
  assert.equal(await confirmQuoteOrders(), 1)
  assert.equal(mail().at(-1).to, 'pat@example.com')
  assert.match(mail().at(-1).subject, /is confirmed$/)
  assert.equal(await confirmQuoteOrders(), 0, 'once')
})

test('follow-ups count a send the old code noted ("Quote link emailed to …") as sent', async () => {
  setup()
  const old = await call({ send: false, email: 'old@example.com' })
  const { addQuoteEvent } = await import('@/lib/quotes/events')
  await addQuoteEvent(old.id, 'note', 'Quote link emailed to old@example.com', { actor: 'Lee (Crazy Seal)' })
  const quiet = await call({ send: false, email: 'quiet@example.com' })
  for (const id of [old.id, quiet.id]) db().tables.quotes.find((r) => r.id === id).expires_at = new Date(Date.now() + 5 * HOUR).toISOString()
  const before = mail().length
  const run = await runQuoteFollowups()
  assert.equal(run.reminders, 1)
  assert.deepEqual(mail().slice(before).map((m) => m.to), ['old@example.com'])
})

test('a website quote that already had a rep, paid through the pay link texted when the email failed, gets its confirmation', async () => {
  setup()
  const site = await createQuote({ audience: 'public', source: 'builder', inputs: ROOF, buyer: { name: 'Pat', email: 'pat@example.com', phone: '2055550111' } }, 'Pat')
  Object.assign(db().tables.quotes.find((r) => r.id === site.id), { rep_id: AMBER.id, ship_to: { street: '9 Elm St', city: 'Mobile', state: 'AL', zip: '36602' }, missing: [] })
  globalThis.__cs.mailDown = true
  const r = await sendStaffQuote(site.id)
  globalThis.__cs.mailDown = false
  assert.equal(r.ok, false)
  assert.ok(r.payUrl)
  assert.equal(events('note').filter((e) => e.data?.taken).length, 0, 'already theirs: nothing taken')
  const failed = events('note').find((e) => e.data?.send_failed)
  assert.equal(failed.data.pay_link, true)
  assert.equal(quoteSendState(await getQuote(site.id), db().tables.quote_events.filter((e) => e.quote_id === site.id)).lastSent, null, 'not counted as sent')
  orderArrives(pay(draftOf(r.payUrl).id))
  assert.equal(await confirmQuoteOrders(), 1)
  assert.equal(mail().at(-1).to, 'pat@example.com')
})

test('Edit with Save and send says so when no pay link could go with it, and why', async () => {
  setup()
  const made = await call()
  let q = await getQuote(made.id)
  globalThis.__cs.shop.refuse = 'Shopify is busy (fake)'
  const r = await updateStaffQuote(made.id, { fromRevision: q.revision, ...CALLER, inputs: { ...ROOF, sqft: 400 }, send: true })
  delete globalThis.__cs.shop.refuse
  assert.equal(r.ok, true, r.ok ? '' : r.error)
  assert.equal(r.sent, true)
  assert.match(r.noPayLink, /Shopify couldn’t make the pay link/)
  assert.equal(editSaved(r, true), 'sent_no_pay')
  q = await getQuote(made.id)
  const state = quoteSendState(q, db().tables.quote_events.filter((e) => e.quote_id === made.id))
  const note = editSavedNote('sent_no_pay', { email: q.email, revision: q.revision, everSent: true, noPayLink: state.lastSent.noPayLink })
  assert.equal(note.tone, 'warn')
  assert.match(note.text, /but without a pay link: Shopify couldn’t make the pay link/)
  assert.equal(editSavedNote('send_failed', { email: q.email, revision: 1, everSent: false }).text, 'Saved, but the email didn’t send. Press Send to customer.')
})

test('a rep who opens checkout on a website quote with Create checkout takes it: tagged for them, and its order confirmed', async () => {
  setup()
  const site = await createQuote({ audience: 'public', source: 'builder', inputs: { ...ROOF, application: 'residential' }, buyer: { name: 'Pat', email: 'pat@example.com', phone: '2055550111' } }, 'Pat')
  Object.assign(db().tables.quotes.find((r) => r.id === site.id), { ship_to: { street: '9 Elm St', city: 'Mobile', state: 'AL', zip: '36602' }, missing: [] })
  const r = await createQuoteCheckout(site.id)
  assert.equal(r.ok, true, r.ok ? '' : r.error)
  const q = await getQuote(site.id)
  assert.equal(q.rep_id, AMBER.id)
  assert.deepEqual(draftOf(q.invoice_url).input.tags, ['quote', q.number, 'Amber', 'Residential'])
  assert.equal(events('checkout').find((e) => e.data?.draft_order_id).data.staff, true)
  orderArrives(pay(draftOf(q.invoice_url).id))
  assert.equal(await confirmQuoteOrders(), 1)
  assert.equal(mail().at(-1).to, 'pat@example.com')
})

test('an Admin handed the buyer’s own open pay link by Create checkout: the order is confirmed; a buyer’s own checkout alone never is', async () => {
  setup({ admin: { email: 'lee@crazyseal.com', name: 'Lee', role: 'admin', via: 'staff' }, rep: null })
  const mk = (email) => createQuote({ audience: 'public', source: 'builder', inputs: ROOF, buyer: { name: 'Pat', email, phone: '2055550111' } }, 'Pat')
  const { createCheckout } = await import('@/lib/quotes/checkout')
  const ids = []
  for (const email of ['own@example.com', 'handed@example.com']) {
    const site = await mk(email)
    Object.assign(db().tables.quotes.find((r) => r.id === site.id), { ship_to: { street: '9 Elm St', city: 'Mobile', state: 'AL', zip: '36602' }, missing: [] })
    assert.equal((await createCheckout(await getQuote(site.id), { actor: 'Pat' })).ok, true)
    ids.push(site.id)
  }
  const r = await createQuoteCheckout(ids[1])
  assert.equal(r.ok, true, r.ok ? '' : r.error)
  assert.equal((await getQuote(ids[1])).rep_id, null, 'an Admin with no rep takes nothing')
  assert.ok(events('note').some((e) => e.quote_id === ids[1] && e.data?.pay_link_to_staff))
  for (const id of ids) orderArrives(pay(draftOf((await getQuote(id)).invoice_url).id))
  assert.equal(await confirmQuoteOrders(), 1)
  assert.deepEqual(mail().filter((m) => /is confirmed$/.test(m.subject)).map((m) => m.to), ['handed@example.com'])
})

test('a pay link whose tagging failed is tagged on the next Resend', async () => {
  setup()
  const site = await createQuote({ audience: 'public', source: 'builder', inputs: { ...ROOF, application: 'residential' }, buyer: { name: 'Pat', email: 'pat@example.com', phone: '2055550111' } }, 'Pat')
  Object.assign(db().tables.quotes.find((r) => r.id === site.id), { ship_to: { street: '9 Elm St', city: 'Mobile', state: 'AL', zip: '36602' }, missing: [] })
  const { createCheckout } = await import('@/lib/quotes/checkout')
  await createCheckout(await getQuote(site.id), { actor: 'Pat' })
  const draftId = (await getQuote(site.id)).shopify_draft_order_id
  globalThis.__cs.shop.tagsDown = true
  assert.equal((await sendStaffQuote(site.id)).ok, true)
  globalThis.__cs.shop.tagsDown = false
  assert.equal(events('note').find((e) => e.data?.taken).data.draft_tagged, false)
  assert.deepEqual(globalThis.__cs.shop.drafts.find((d) => d.id === draftId).input.tags, ['quote', site.number])
  assert.equal((await sendStaffQuote(site.id)).ok, true)
  assert.deepEqual(globalThis.__cs.shop.drafts.find((d) => d.id === draftId).input.tags, ['quote', site.number, 'Amber', 'Residential'])
})

test('an order staff link by hand gets no confirmation from us (it came some other way)', async () => {
  setup()
  const made = await call({ send: false })
  db().tables.shopify_orders.push({ id: randomUUID(), shopify_id: 'gid://shopify/Order/777', legacy_resource_id: '777', name: '#777', total_price: 1264.5, shopify_created_at: new Date().toISOString(), custom_attributes: [], deleted_at: null })
  const r = await linkQuoteOrder(made.id, '#777')
  assert.equal(r.ok, true, r.ok ? '' : r.error)
  assert.equal((await getQuote(made.id)).status, 'ordered')
  assert.equal(await confirmQuoteOrders(), 0)
})

test('Send refuses a contractor’s own portal quote on the server too', async () => {
  setup({ admin: { email: 'lee@crazyseal.com', name: 'Lee', role: 'admin', via: 'staff' }, rep: null })
  const c = { id: randomUUID(), company: 'Roof Pros', email: 'casey@roofpros.example', phone: '3035550100', zip: '80022', payment_terms: 'card', pricing_tier_id: null, rep_id: null, shopify_customer_ids: [] }
  db().tables.contractors.push(c)
  const q = await createQuote({ audience: 'contractor', source: 'portal', inputs: ROOF, buyer: { name: 'Casey', email: c.email, phone: c.phone }, contractor: c }, 'Casey')
  const r = await sendStaffQuote(q.id)
  assert.equal(r.ok, false)
  assert.match(r.error, /Email the link again/)
  assert.equal(globalThis.__cs.shop.drafts.length, 0)
})

test('Edit of a hybrid roof’s direct-to-deck part reprices it, like any other roof change (merge of 2026-12-14)', async () => {
  // The staff builder asks how much of a hybrid goes direct to deck (wave2/7); Edit before checkout
  // (wave1/1) must see a change there as a new roof, or it saves nothing and sends the old price.
  setup()
  const HYBRID = { ...ROOF, installMethod: 'hybrid', deckSqft: 50 }
  const made = await call({ inputs: HYBRID })
  assert.equal(made.ok, true, made.error)
  const q = await getQuote(made.id)
  assert.equal(q.inputs.deckSqft, 50)
  const first = q.invoice_url
  const edited = await updateStaffQuote(made.id, { fromRevision: q.revision, ...CALLER, inputs: { ...HYBRID, deckSqft: 250 }, send: true })
  assert.equal(edited.ok, true, edited.error)
  assert.equal(edited.priceChanged, true, 'a new direct-to-deck part is a new roof')
  const after = await getQuote(made.id)
  assert.equal(after.revision, q.revision + 1)
  assert.equal(after.inputs.deckSqft, 250)
  assert.notEqual(after.total, q.total, 'priced for the new split')
  assert.equal(liveDrafts().length, 1, 'only the new pay link can be paid')
  assert.notEqual(after.invoice_url, first)
  assert.ok(mail().at(-1).html.includes(after.invoice_url), 'and the email carries the new one')
})
