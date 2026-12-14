// Replays the QuoteCheckout model's shortest paths against Crazy Seal's real quote code (the working
// tree on chore/nextjs-security-patch, with the fixes of 2026-12-05): the public link's routes
// (/api/quotes/<token>/checkout, refresh, info, specialist), createCheckout, repriceQuote,
// updateBuyerInfo, requestHandoff, the admin's quote actions, the portal's quote actions, the
// follow-up cron and the admin list's Needs staff filter, with a fake database, a fake Shopify and
// a clock the test moves. link_quote_order runs as its JavaScript copy in quote-checkout.fakes.mjs
// (quote-checkout.sql-check.mjs checks the SQL itself does the same).
//
// A test named "holds" asserts the rule on the path where it used to break (each was a "breaks" test
// until the fix of 2026-12-05). A test named "still" asserts what's left by design: a fault Shopify
// alone can fix, or the time until an ended offer's checkout is closed, and how staff hear of it.
// Run with: node --import ./quote-checkout.register.mjs --test quote-checkout.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { advance, HOUR, liveDrafts, newDb, newShop, orderArrives, orderDeleted, pay } from './quote-checkout.fakes.mjs'

const { createQuote } = await import('@/lib/quotes/create')
const { getQuote, listAdminQuotes } = await import('@/lib/quotes/data')
const { closeEndedCheckouts } = await import('@/lib/quotes/checkout')
const { runQuoteFollowups } = await import('@/lib/quotes/followups')
const admin = await import('@/lib/quotes/admin-actions')
const portal = await import('@/lib/quotes/portal-actions')
const { normalizeProposal, proposalBreakdown, proposalMaterials, repricedSinceSaved } = await import('@/lib/quotes/proposal')
const { stripCosts } = await import('@/lib/pricing/types')
const routes = {
  checkout: (await import('@/app/api/quotes/[token]/checkout/route')).POST,
  refresh: (await import('@/app/api/quotes/[token]/refresh/route')).POST,
  info: (await import('@/app/api/quotes/[token]/info/route')).POST,
  specialist: (await import('@/app/api/quotes/[token]/specialist/route')).POST,
}

const STAFF_A = { email: 'ann@crazyseal.com', name: 'Ann', role: 'developer', via: 'staff' }
const STAFF_B = { email: 'ben@crazyseal.com', name: 'Ben', role: 'developer', via: 'staff' }
// 300 sq ft over an existing roof: about $1,265 at the 10% live offer, free shipping, a phone needed.
const ROOF = { application: 'commercial', installMethod: 'over-existing', sqft: 300, rvLengthFt: null, seamsFt: 0, color: 'White' }

function setup() {
  const db = newDb()
  globalThis.__cs = { db, shop: newShop(), mail: [], admin: STAFF_A, viewer: null, after: [] }
  return db
}
const db = () => globalThis.__cs.db
const publicQuote = (buyer = {}) =>
  createQuote({ audience: 'public', source: 'builder', inputs: ROOF, buyer: { name: 'Dana Lopez', email: 'dana@example.com', phone: '2055550100', ...buyer } }, 'Dana Lopez')
let ip = 0
// A POST to /api/quotes/<token>/<route>, from its own IP so the routes' rate limits never bite.
async function onLink(route, token, body = {}) {
  const res = await routes[route](
    new Request(`https://crazyseal.com/api/quotes/${token}/${route}/`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.${ip >> 8}.${++ip & 255}` }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ token }) },
  )
  return { status: res.status, body: await res.json() }
}
// Runs what after() queued (the end of each request), as the server would.
async function runAfter() {
  const tasks = globalThis.__cs.after.splice(0)
  for (const task of tasks) await task()
}
const events = (kind) => db().tables.quote_events.filter((e) => e.kind === kind)
const needsStaff = async () => (await listAdminQuotes({ status: 'needs_staff', audience: 'all', page: 1 })).rows.map((r) => r.number)
const draftOf = (url) => globalThis.__cs.shop.drafts.find((d) => d.invoiceUrl === url)
const setOffer = (pct) => {
  db().tables.pricing_settings[0].offer_discount_pct = pct
}

// A contractor on card or terms, signed in to the portal as its owner.
function contractor(terms) {
  const c = { id: randomUUID(), company: 'Roof Pros', email: 'casey@roofpros.example', phone: '3035550100', zip: '80022', payment_terms: terms, pricing_tier_id: null, rep_id: null, shopify_customer_ids: [] }
  db().tables.contractors.push(c)
  globalThis.__cs.viewer = { proUserId: randomUUID(), hasAccount: true, name: 'Casey', email: c.email, readOnly: false, role: 'owner', member: null, contractor: { ...c }, contractorName: 'Roof Pros' }
}
// Staff switch the contractor between card and terms; the portal reads the record on each request.
function setTerms(terms) {
  db().tables.contractors[0].payment_terms = terms
  globalThis.__cs.viewer.contractor.payment_terms = terms
}
async function contractorQuote() {
  const made = await portal.createPortalQuote({ inputs: ROOF })
  assert.equal(made.ok, true, made.error)
  return getQuote(made.id)
}
// Runs fn once, right before (or after) the first query that matches.
function onceBefore(match, fn) {
  let done = false
  db().hooks.before.push(async (q) => {
    if (done || !match(q)) return
    done = true
    await fn(q)
  })
}

// ---------------------------------------------------------------- paying

/** Admin → Pricing → Rules → Close invoices when the offer ends (close_expired_checkouts, 043; off by default). */
const closeEndedOffers = () => {
  globalThis.__cs.db.tables.pricing_settings[0].close_expired_checkouts = true
}

test('EndedOffersCantBePaid holds once a sweep runs: the follow-up cron closes an ended offer’s invoice', async () => {
  setup()
  closeEndedOffers()
  const q = await publicQuote()
  // 1-3. The buyer checks out: claim, Shopify's draft, the save.
  const opened = await onLink('checkout', q.token)
  assert.equal(opened.status, 200)
  // 4. The 72-hour offer ends. 5. The daily cron runs (it needs no CRON_SECRET).
  advance(73 * HOUR)
  const run = await runQuoteFollowups()
  assert.equal(run.closed, 1)
  assert.equal(liveDrafts().length, 0, 'the invoice is deleted in Shopify')
  assert.throws(() => pay(draftOf(opened.body.url).id), /no longer exists/)
  const after = await getQuote(q.id)
  assert.equal(after.status, 'open')
  assert.equal(after.shopify_draft_order_id, null)
  assert.match(events('checkout').at(-1).summary, /Checkout closed \(the offer ended before the invoice was paid\)/)
})

test('EndedOffersCantBePaid holds once a sweep runs: any quote page or link closes ended offers after its response', async () => {
  setup()
  closeEndedOffers()
  const q = await publicQuote()
  const opened = await onLink('checkout', q.token)
  await runAfter()
  advance(73 * HOUR)
  // Anyone using a quote link (this buyer, or another quote's) schedules the sweep with after().
  assert.equal((await onLink('checkout', q.token)).status, 409)
  assert.equal(liveDrafts().length, 1, 'not yet: the sweep runs once the response is out')
  await runAfter()
  assert.equal(liveDrafts().length, 0)
  assert.throws(() => pay(draftOf(opened.body.url).id), /no longer exists/)
})

test('by default (the setting off, as main has always worked), an ended offer’s invoice stays payable: neither the sweep nor the cron closes it', async () => {
  setup()
  const q = await publicQuote()
  const opened = await onLink('checkout', q.token)
  await runAfter()
  advance(73 * HOUR)
  assert.equal((await onLink('checkout', q.token)).status, 409)
  await runAfter()
  assert.equal((await runQuoteFollowups()).closed, 0)
  assert.equal(liveDrafts().length, 1)
  assert.equal((await getQuote(q.id)).shopify_draft_order_id, draftOf(opened.body.url).id)
})

test('still: until a sweep runs, an ended offer’s invoice can be paid, and staff are told it was paid late', async () => {
  setup()
  const q = await publicQuote()
  const opened = await onLink('checkout', q.token)
  advance(73 * HOUR)
  // Shopify drafts don't expire on their own: between the offer ending and the next sweep (a page
  // or link in use, at most a minute apart per server, or the daily cron), the invoice still works.
  const order = pay(draftOf(opened.body.url).id)
  orderArrives(order)
  const after = await getQuote(q.id)
  assert.equal(after.status, 'ordered')
  const late = events('checkout').find((e) => e.data?.paid_after_offer)
  assert.ok(late, 'the trigger notes it was paid after the offer ended')
  assert.match(late.summary, /paid after the quote's offer ended/)
  assert.equal(await closeEndedCheckouts(), 0, 'an ordered quote is left alone')
})

test('PaidOnce holds: linking an order by hand closes the quote’s open invoice first', async () => {
  setup()
  const q = await publicQuote()
  const opened = await onLink('checkout', q.token)
  // The buyer phoned the order in instead; it reached the store copy.
  db().tables.shopify_orders.push({ id: randomUUID(), shopify_id: 'gid://shopify/Order/555', legacy_resource_id: '555', name: '#555', total_price: 1264.5, shopify_created_at: new Date().toISOString(), custom_attributes: [], deleted_at: null })
  // 4. Staff link it by hand.
  assert.deepEqual(await admin.linkQuoteOrder(q.id, '#555'), { ok: true, message: 'Linked to #555' })
  const linked = await getQuote(q.id)
  assert.equal(linked.status, 'ordered')
  assert.equal(linked.shopify_draft_order_id, null)
  assert.equal(liveDrafts().length, 0)
  // 5. The invoice can't be paid as well.
  assert.throws(() => pay(draftOf(opened.body.url).id), /no longer exists/)
})

test('PaidOnce holds: linking by hand a quote whose invoice was just paid refuses, and the quote is ordered with the paid one', async () => {
  setup()
  const q = await publicQuote()
  const opened = await onLink('checkout', q.token)
  const paid = pay(draftOf(opened.body.url).id)
  db().tables.shopify_orders.push({ id: randomUUID(), shopify_id: 'gid://shopify/Order/555', legacy_resource_id: '555', name: '#555', total_price: 1264.5, shopify_created_at: new Date().toISOString(), custom_attributes: [], deleted_at: null })
  const res = await admin.linkQuoteOrder(q.id, '#555')
  assert.equal(res.ok, false)
  assert.match(res.error, /just paid in Shopify \(#1001\).*Check whether #555 is a second payment/)
  assert.equal((await getQuote(q.id)).shopify_order_id, paid.id)
})

test('PaidOnce holds: a reprice before the paid order arrives finds the draft paid, orders the quote and changes nothing else', async () => {
  setup()
  const q = await publicQuote()
  const first = await onLink('checkout', q.token)
  // The buyer pays; the order hasn't reached the store copy yet (a webhook in flight).
  const order1 = pay(draftOf(first.body.url).id)
  // Staff reprice the quote, still at checkout.
  const res = await admin.repriceQuoteAsStaff(q.id)
  assert.equal(res.ok, false)
  assert.match(res.error, /just paid in Shopify \(#1001\)/)
  const now = await getQuote(q.id)
  assert.equal(now.status, 'ordered')
  assert.equal(now.revision, 1, 'not repriced')
  assert.equal(now.shopify_order_id, order1.id)
  // No second checkout: the quote is ordered.
  assert.equal((await onLink('checkout', q.token)).status, 409)
  orderArrives(order1)
  assert.equal(events('duplicate_order').length, 0)
  assert.equal(events('ordered').length, 1, 'ordered once, when the paid draft was found')
})

test('PaidOnce holds: the buyer paying while a reprice closes the draft stops the reprice', async () => {
  setup()
  const q = await publicQuote()
  await onLink('checkout', q.token)
  let order1
  // Between the status check (open) and the delete, the buyer pays. Shopify won't delete a paid
  // draft, so the delete fails, and the second look finds it paid.
  globalThis.__cs.shop.beforeDelete = async (id) => {
    globalThis.__cs.shop.beforeDelete = null
    order1 = pay(id)
  }
  const res = await admin.repriceQuoteAsStaff(q.id)
  assert.equal(res.ok, false)
  const now = await getQuote(q.id)
  assert.equal(now.status, 'ordered')
  assert.equal(now.shopify_order_id, order1.id)
  assert.equal(now.revision, 1)
  assert.equal((await onLink('checkout', q.token)).status, 409)
})

test('OneInvoiceAtATime holds: two Check out clicks at once make one draft and share its link', async () => {
  setup()
  const q = await publicQuote()
  const [a, b] = await Promise.all([onLink('checkout', q.token), onLink('checkout', q.token)])
  assert.equal(a.status, 200)
  assert.equal(b.status, 200)
  assert.equal(a.body.url, b.body.url)
  assert.equal(globalThis.__cs.shop.drafts.length, 1)
})

test('OneInvoiceAtATime holds: a checkout that outlives its two-minute claim loses to the next one, and its draft is deleted', async () => {
  setup()
  const q = await publicQuote()
  let second
  // Shopify is slow on the first draft: two minutes pass and the buyer clicks again.
  globalThis.__cs.shop.beforeCreate = async () => {
    globalThis.__cs.shop.beforeCreate = null
    advance(3 * 60_000)
    second = await onLink('checkout', q.token)
  }
  const first = await onLink('checkout', q.token)
  assert.equal(second.status, 200)
  assert.deepEqual(first, { status: 409, body: { error: 'This quote changed while checkout was opening. Reload the page and try again.', handedOff: false, busy: false } })
  assert.deepEqual(liveDrafts().map((d) => d.invoiceUrl), [second.body.url])
  assert.equal((await getQuote(q.id)).invoice_url, second.body.url)
})

test('ClosedQuotesCantBePaid holds: cancelling deletes the invoice in Shopify', async () => {
  setup()
  const q = await publicQuote()
  const opened = await onLink('checkout', q.token)
  assert.deepEqual(await admin.cancelQuote(q.id, 'Buyer went elsewhere'), { ok: true, message: 'Cancelled' })
  assert.equal(liveDrafts().length, 0)
  assert.throws(() => pay(draftOf(opened.body.url).id), /no longer exists/)
})

// ---------------------------------------------------------------- staff

test('HandedOffQuotesAreListed holds: when Shopify refuses the draft, the quote goes to Needs staff', async () => {
  setup()
  const q = await publicQuote()
  globalThis.__cs.shop.refuse = 'Variant is no longer available'
  const res = await onLink('checkout', q.token)
  assert.equal(res.status, 502)
  const after = await getQuote(q.id)
  assert.equal(after.status, 'open')
  assert.equal(after.handoff, 'no_access')
  assert.deepEqual(await needsStaff(), [q.number])
  assert.match(globalThis.__cs.mail.at(-1).subject, /^Checkout failed/)
})

test('OverrideKept holds: a Reprice that lands during an override makes the override fail, and the stored override matches the price', async () => {
  setup()
  const q = await publicQuote()
  let ben
  // Ann's override is saved in her reprice's update; right before it, Ben presses Reprice.
  onceBefore(
    ({ table, op, query }) => table === 'quotes' && op === 'update' && query.payload.price_override?.discountPct === 25,
    async () => {
      globalThis.__cs.admin = STAFF_B
      ben = await admin.repriceQuoteAsStaff(q.id)
      globalThis.__cs.admin = STAFF_A
    },
  )
  const ann = await admin.overrideQuotePrice(q.id, { discountPct: '25', freight: '', reason: 'Matching a competitor' })
  assert.equal(ben.ok, true)
  assert.deepEqual(ann, { ok: false, error: 'This quote changed while you were working. Reload and try again.' })
  const after = await getQuote(q.id)
  assert.equal(after.price_override, null, 'no override saved')
  assert.equal(after.discount_pct, 10, 'and none in the price')
  // Ann tries again: the override and the price made with it land together.
  assert.equal((await admin.overrideQuotePrice(q.id, { discountPct: '25', freight: '', reason: 'Matching a competitor' })).ok, true)
  const again = await getQuote(q.id)
  assert.equal(again.price_override.discountPct, 25)
  assert.equal(again.discount_pct, 25)
  // The buyer's refresh after the offer ends keeps it.
  advance(73 * HOUR)
  assert.equal((await onLink('refresh', q.token)).status, 200)
  assert.equal((await getQuote(q.id)).discount_pct, 25)
})

test('OverrideKept holds: of two overrides at once, the one saved is the one the price was made with', async () => {
  setup()
  const q = await publicQuote()
  globalThis.__cs.admin = STAFF_A
  const ann = admin.overrideQuotePrice(q.id, { discountPct: '20', freight: '', reason: 'Volume' })
  globalThis.__cs.admin = STAFF_B
  const ben = admin.overrideQuotePrice(q.id, { discountPct: '30', freight: '', reason: 'Competitor' })
  const results = await Promise.all([ann, ben])
  assert.equal(results.filter((r) => r.ok).length, 1)
  const after = await getQuote(q.id)
  assert.equal(after.revision, 2)
  assert.equal(after.discount_pct, after.price_override.discountPct, 'the saved override is the one in the price')
})

test('OrderedStaysOrdered holds: Reopen refuses once an order was linked while it ran', async () => {
  setup()
  const q = await publicQuote()
  // 1. Marked lost.
  assert.equal((await admin.markQuoteLost(q.id, 'No answer')).ok, true)
  db().tables.shopify_orders.push({ id: randomUUID(), shopify_id: 'gid://shopify/Order/777', name: '#777', total_price: 1264.5, shopify_created_at: new Date().toISOString(), custom_attributes: [], deleted_at: null })
  // 2. Ann presses Reopen (it reads the quote, lost); 3. Ben links the buyer's order; 4. Ann's write.
  onceBefore(
    ({ table, op, query }) => table === 'quotes' && op === 'update' && query.payload.status === 'open',
    async () => {
      globalThis.__cs.admin = STAFF_B
      assert.equal((await admin.linkQuoteOrder(q.id, '#777')).ok, true)
      globalThis.__cs.admin = STAFF_A
    },
  )
  assert.deepEqual(await admin.reopenQuote(q.id), { ok: false, error: 'This quote changed (an order may have arrived). Reload and try again.' })
  const after = await getQuote(q.id)
  assert.equal(after.status, 'ordered')
  assert.equal(after.shopify_order_id, 'gid://shopify/Order/777')
  assert.equal((await onLink('checkout', q.token)).status, 409, 'no new invoice for an ordered quote')
})

// ---------------------------------------------------------------- contractors

test('PlaceOrderIsHeard holds: a contractor moved from terms to card gets the quote refreshed, then checkout, not a promise nobody hears', async () => {
  setup()
  contractor('terms')
  const q = await contractorQuote()
  assert.equal(q.handoff, 'terms')
  // 1. Staff move the contractor to card.
  setTerms('card')
  // 2. Place order prices the quote again (every handoff worked out afresh) and asks them to check it.
  const first = await portal.placePortalOrder(q.id)
  assert.deepEqual(first, { ok: true, message: 'Your account now pays by card, so this quote was refreshed at today’s prices. Check it, then press Place order.' })
  const refreshed = await getQuote(q.id)
  assert.equal(refreshed.handoff, null)
  assert.equal(refreshed.revision, 2)
  // 3. Place order again: checkout.
  const placed = await portal.placePortalOrder(q.id)
  assert.equal(placed.ok, true, placed.error)
  assert.ok(draftOf(placed.url), 'a Shopify invoice to pay')
  assert.equal((await getQuote(q.id)).status, 'checkout')
})

test('PaidOnce holds: a contractor moved to terms who orders has their open card checkout closed first', async () => {
  setup()
  contractor('card')
  const q = await contractorQuote()
  const placed = await portal.placePortalOrder(q.id)
  assert.equal(placed.ok, true)
  setTerms('terms')
  assert.deepEqual(await portal.placePortalOrder(q.id), { ok: true, message: 'Sent to Crazy Seal. They’ll confirm the order and invoice you.' })
  assert.equal(liveDrafts().length, 0, 'the card invoice can’t be paid as well')
  assert.equal((await getQuote(q.id)).handoff, 'terms')
})

test('PlaceOrderIsHeard holds: on terms, Place order tells staff', async () => {
  setup()
  contractor('card')
  const q = await contractorQuote()
  setTerms('terms')
  const before = globalThis.__cs.mail.length
  assert.deepEqual(await portal.placePortalOrder(q.id), { ok: true, message: 'Sent to Crazy Seal. They’ll confirm the order and invoice you.' })
  assert.equal(globalThis.__cs.mail.length, before + 1, 'staff are emailed')
  assert.equal((await getQuote(q.id)).handoff, 'terms')
})

test('LinkIsNoWayAroundThePortal holds: the public link changes nothing on a contractor’s quote', async () => {
  setup()
  contractor('card')
  const q = await contractorQuote()
  assert.equal(q.handoff, null)
  for (const [route, body] of [['checkout', {}], ['specialist', { message: 'hi' }], ['info', { shipTo: { street: '1 Elsewhere Rd', city: 'Mobile', state: 'AL', zip: '36602' } }]]) {
    assert.equal((await onLink(route, q.token, body)).status, 403, route)
  }
  advance(73 * HOUR)
  assert.equal((await onLink('refresh', q.token)).status, 403)
  const after = await getQuote(q.id)
  assert.equal(after.handoff, null)
  assert.equal(after.ship_to, q.ship_to)
  assert.equal(after.revision, 1)
})

test('SavedProposalMatchesPrint holds: after a reprice the printable proposal still shows the saved total', async () => {
  setup()
  contractor('card')
  const q = await contractorQuote()
  // 1. The contractor saves a proposal for their customer (with the materials it priced).
  const saved = await portal.savePortalProposal(q.id, {
    materialMarkupPct: 30, items: [{ component: 'coating', description: 'Labor', quantity: 1, unit: 'lot', rate: 2000 }], discount: 0, taxPct: 0, depositPct: 50, validDays: 30,
  })
  assert.deepEqual(saved, { ok: true, message: 'Proposal saved' })
  // 2. Staff reprice; the live offer is 5% now, so the quote's lines change.
  setOffer(5)
  assert.equal((await admin.repriceQuoteAsStaff(q.id)).ok, true)
  // What /print/proposal/<id> shows: the breakdown of the materials saved with the proposal.
  const now = await getQuote(q.id)
  const proposal = normalizeProposal(now.proposal, now.inputs, {})
  const { lines, freight } = proposalMaterials(proposal, stripCosts(now.lines), now.shipping_total ?? 0)
  const printed = proposalBreakdown(lines, freight, proposal)
  assert.equal(printed.total, now.proposal.total)
  // The builder knows the quote moved on, so it can tell the contractor to save again.
  assert.equal(repricedSinceSaved(proposal, stripCosts(now.lines), now.shipping_total ?? 0), true)
  // Priced from today's lines the total differs: that's the drift the saved materials prevent.
  assert.notEqual(proposalBreakdown(stripCosts(now.lines), now.shipping_total ?? 0, proposal).total, now.proposal.total)
})

// ---------------------------------------------------------------- Save changes and Delete quote
// The portal builder's Save changes (updatePortalQuote: ContractorEdits) and Delete quote
// (deletePortalQuote: ContractorDeletes), added 2026-12-05 on top of the fixes. today-contractor.cfg
// and today-contractor-faults.cfg check them; DeletedQuotesCantBePaid is their rule.

const BIGGER = { ...ROOF, sqft: 600 }
// Runs fn right before createCheckout saves its new draft on the quote (the claim is held, no draft yet).
const beforeDraftSaved = (fn) => onceBefore(({ table, op, query }) => table === 'quotes' && op === 'update' && Boolean(query.payload?.shopify_draft_order_id), fn)

test('holds: Save changes prices the new answers as the next revision and closes the open checkout first', async () => {
  setup()
  contractor('card')
  const q = await contractorQuote()
  const placed = await portal.placePortalOrder(q.id)
  assert.equal(placed.ok, true, placed.error)
  const saved = await portal.updatePortalQuote(q.id, { inputs: BIGGER, revision: 1 })
  assert.equal(saved.ok, true, saved.error)
  assert.equal(saved.quote.revision, 2)
  const after = await getQuote(q.id)
  assert.equal(after.inputs.sqft, 600)
  assert.equal(after.status, 'open')
  assert.equal(after.shopify_draft_order_id, null)
  assert.ok(after.total > q.total, 'priced for the bigger roof')
  assert.equal(liveDrafts().length, 0, 'the old invoice is deleted in Shopify')
  assert.throws(() => pay(draftOf(placed.url).id), /no longer exists/)
})

test('holds: Save changes from an older revision is refused, so it can’t undo a newer change', async () => {
  setup()
  contractor('card')
  const q = await contractorQuote()
  assert.equal((await portal.updatePortalQuote(q.id, { inputs: BIGGER, revision: 1 })).ok, true)
  const stale = await portal.updatePortalQuote(q.id, { inputs: ROOF, revision: 1 })
  assert.equal(stale.ok, false)
  assert.match(stale.error, /changed since you opened it/)
  assert.equal((await getQuote(q.id)).inputs.sqft, 600)
})

test('holds: the same answers make no new revision, so saving again doesn’t restart the live offer', async () => {
  setup()
  contractor('card')
  const q = await contractorQuote()
  const same = await portal.updatePortalQuote(q.id, { inputs: ROOF, revision: 1 })
  assert.equal(same.ok, true, same.error)
  assert.equal(same.quote.revision, 1)
  assert.equal((await getQuote(q.id)).expires_at, q.expires_at)
})

// A hybrid (2026-12-08): part direct to deck, part over the existing roof. Its split is saved with the
// quote, so a reprice prices the same materials, and only a different split is a change.
test('holds: a hybrid quote keeps its split: a reprice prices the same materials, the same answers make no new revision', async () => {
  setup()
  contractor('card')
  const HYBRID = { application: 'rv', installMethod: 'hybrid', sqft: null, rvLengthFt: 38, deckLengthFt: 8, seamsFt: 40, color: 'White' }
  const made = await portal.createPortalQuote({ inputs: HYBRID })
  assert.equal(made.ok, true, made.error)
  const q = await getQuote(made.id)
  assert.equal(q.inputs.deckLengthFt, 8)
  const qty = (lines) => lines.map((l) => `${l.variant_title} x${l.quantity}`).join(', ')
  // 304 sq ft: 64 direct to deck at 75 and 240 over at 100 = 3.25 gallons a coat, so 4 x 2 coats = 8 (5 + 3).
  assert.equal(qty(q.lines), '5 Gallon / White x1, 3 Gallon / White x1, 1 Gallon / White x1, 1 Tube / White x1, 1 Gallon / Clear x1')
  assert.equal((await admin.repriceQuoteAsStaff(q.id)).ok, true)
  const repriced = await getQuote(q.id)
  assert.equal(repriced.revision, 2)
  assert.deepEqual(repriced.inputs, q.inputs, 'the split is kept')
  assert.equal(qty(repriced.lines), qty(q.lines))
  assert.equal(repriced.total, q.total)
  // Saving the same hybrid answers changes nothing; a bigger direct-to-deck part is a new revision.
  const same = await portal.updatePortalQuote(q.id, { inputs: HYBRID, revision: 2 })
  assert.equal(same.quote.revision, 2)
  const more = await portal.updatePortalQuote(q.id, { inputs: { ...HYBRID, deckLengthFt: 37 }, revision: 2 })
  assert.equal(more.ok, true, more.error)
  assert.equal(more.quote.revision, 3)
  const after = await getQuote(q.id)
  assert.equal(after.inputs.deckLengthFt, 37)
  // 296 at 75 and 8 at 100 = 4.03 a coat, so 5 x 2 = 10 gallons (5 + 5).
  assert.match(qty(after.lines), /^5 Gallon \/ White x2, /)
  assert.ok(after.total > q.total)
})

test('DeletedQuotesCantBePaid holds: Delete quote closes its open checkout first, so the invoice can’t be paid', async () => {
  setup()
  contractor('card')
  const q = await contractorQuote()
  const placed = await portal.placePortalOrder(q.id)
  assert.equal(placed.ok, true, placed.error)
  assert.deepEqual(await portal.deletePortalQuote(q.id), { ok: true, message: `${q.number} deleted` })
  assert.equal(await getQuote(q.id), null)
  assert.equal(liveDrafts().length, 0)
  assert.throws(() => pay(draftOf(placed.url).id), /no longer exists/)
})

test('holds: a quote whose invoice was just paid isn’t deleted: it’s ordered and stays on record', async () => {
  setup()
  contractor('card')
  const q = await contractorQuote()
  const placed = await portal.placePortalOrder(q.id)
  pay(draftOf(placed.url).id)
  const res = await portal.deletePortalQuote(q.id)
  assert.equal(res.ok, false)
  assert.match(res.error, /just paid in Shopify .* It stays on record with its order\./)
  assert.equal((await getQuote(q.id)).status, 'ordered')
  assert.match((await portal.deletePortalQuote(q.id)).error, /An ordered quote stays on record/)
})

test('holds: Delete quote waits while another request is opening the quote’s checkout', async () => {
  setup()
  contractor('card')
  const q = await contractorQuote()
  let during
  beforeDraftSaved(async () => {
    during = await portal.deletePortalQuote(q.id)
  })
  const placed = await portal.placePortalOrder(q.id)
  assert.equal(during.ok, false)
  assert.match(during.error, /checkout is opening/)
  assert.equal(placed.ok, true, 'the checkout opens')
  assert.ok(await getQuote(q.id), 'not deleted')
})

test('DeletedQuotesCantBePaid holds: a checkout still opening after its claim went stale is dropped once the quote is deleted', async () => {
  setup()
  contractor('card')
  const q = await contractorQuote()
  let during
  beforeDraftSaved(async () => {
    // Shopify took over two minutes: the claim is stale, so Delete quote goes ahead.
    advance(3 * 60_000)
    during = await portal.deletePortalQuote(q.id)
  })
  const placed = await portal.placePortalOrder(q.id)
  assert.equal(during.ok, true, during.error)
  assert.equal(placed.ok, false, 'no invoice link handed out')
  assert.equal(liveDrafts().length, 0, 'the new draft is deleted again')
  assert.equal(await getQuote(q.id), null)
})

test('still: while Shopify can’t close the checkout, Delete quote deletes nothing and says to try again', async () => {
  setup()
  contractor('card')
  const q = await contractorQuote()
  const placed = await portal.placePortalOrder(q.id)
  globalThis.__cs.shop.deleteFails = true
  const res = await portal.deletePortalQuote(q.id)
  assert.equal(res.ok, false)
  assert.match(res.error, /couldn’t be closed, so nothing was changed/)
  const after = await getQuote(q.id)
  assert.ok(after, 'not deleted')
  assert.equal(after.shopify_draft_order_id, draftOf(placed.url).id, 'still pointing at its draft')
  globalThis.__cs.shop.deleteFails = false
  assert.equal((await portal.deletePortalQuote(q.id)).ok, true)
  assert.equal(liveDrafts().length, 0)
})

test('holds: once a contractor on terms asks Crazy Seal to invoice a quote, the portal can’t change or delete it', async () => {
  setup()
  contractor('terms')
  const q = await contractorQuote()
  assert.equal((await portal.placePortalOrder(q.id)).ok, true)
  assert.match((await portal.updatePortalQuote(q.id, { inputs: BIGGER, revision: 1 })).error, /asked Crazy Seal to invoice this order/)
  assert.match((await portal.deletePortalQuote(q.id)).error, /asked Crazy Seal to invoice this order/)
  assert.equal((await getQuote(q.id)).revision, 1)
})

test('holds: deleting a quote that was with staff tells staff', async () => {
  setup()
  contractor('card')
  const q = await contractorQuote()
  globalThis.__cs.shop.refuse = 'Variant is no longer available'
  assert.equal((await portal.placePortalOrder(q.id)).ok, false)
  assert.equal((await getQuote(q.id)).handoff, 'no_access')
  const before = globalThis.__cs.mail.length
  assert.equal((await portal.deletePortalQuote(q.id)).ok, true)
  assert.equal(globalThis.__cs.mail.length, before + 1)
  assert.match(globalThis.__cs.mail.at(-1).subject, /^A contractor deleted a quote that was with staff/)
})

// ---------------------------------------------------------------- staff Delete quote
// Admin > Quotes > a quote, the bin (deleteQuoteAsStaff), added 2026-12-13 for test quotes: the
// same guarded delete as the portal's (ContractorDeletes), by Admins and Developers only.

test('DeletedQuotesCantBePaid holds for staff: Delete quote closes the buyer’s open checkout first', async () => {
  setup()
  const q = await publicQuote()
  const opened = await onLink('checkout', q.token)
  assert.equal(opened.status, 200)
  assert.deepEqual(await admin.deleteQuoteAsStaff(q.id), { ok: true, message: `${q.number} deleted` })
  assert.equal(await getQuote(q.id), null)
  assert.equal(liveDrafts().length, 0, 'the invoice is deleted in Shopify')
  assert.throws(() => pay(draftOf(opened.body.url).id), /no longer exists/)
  assert.equal((await onLink('checkout', q.token)).status, 404, 'the buyer’s link no longer finds it')
})

test('holds: only Admins and Developers can delete a quote', async () => {
  setup()
  const q = await publicQuote()
  for (const role of ['staff', 'sales_rep']) {
    globalThis.__cs.admin = { ...STAFF_A, role }
    const res = await admin.deleteQuoteAsStaff(q.id)
    assert.equal(res.ok, false, role)
    assert.match(res.error, /Only Admins and Developers/)
  }
  assert.ok(await getQuote(q.id), 'not deleted')
  globalThis.__cs.admin = { ...STAFF_A, role: 'admin' }
  assert.equal((await admin.deleteQuoteAsStaff(q.id)).ok, true)
  assert.equal(await getQuote(q.id), null)
})

test('holds: staff can’t delete an ordered quote, or one whose invoice was just paid', async () => {
  setup()
  const q = await publicQuote()
  const opened = await onLink('checkout', q.token)
  pay(draftOf(opened.body.url).id)
  const res = await admin.deleteQuoteAsStaff(q.id)
  assert.equal(res.ok, false)
  assert.match(res.error, /just paid in Shopify .* It stays on record with its order\./)
  assert.equal((await getQuote(q.id)).status, 'ordered')
  assert.match((await admin.deleteQuoteAsStaff(q.id)).error, /An ordered quote stays on record/)
})

test('still: while Shopify can’t close the checkout, staff Delete quote deletes nothing and says to try again', async () => {
  setup()
  const q = await publicQuote()
  const opened = await onLink('checkout', q.token)
  globalThis.__cs.shop.deleteFails = true
  const res = await admin.deleteQuoteAsStaff(q.id)
  assert.equal(res.ok, false)
  assert.match(res.error, /couldn’t be closed, so nothing was changed/)
  assert.equal((await getQuote(q.id)).shopify_draft_order_id, draftOf(opened.body.url).id, 'still pointing at its draft')
  globalThis.__cs.shop.deleteFails = false
  assert.equal((await admin.deleteQuoteAsStaff(q.id)).ok, true)
  assert.equal(liveDrafts().length, 0)
})

test('holds: staff Delete quote waits while another request is opening the quote’s checkout', async () => {
  setup()
  const q = await publicQuote()
  let during
  beforeDraftSaved(async () => {
    during = await admin.deleteQuoteAsStaff(q.id)
  })
  const opened = await onLink('checkout', q.token)
  assert.equal(during.ok, false)
  assert.match(during.error, /checkout is opening/)
  assert.equal(opened.status, 200, 'the checkout opens')
  assert.ok(await getQuote(q.id), 'not deleted')
})

test('holds: staff can delete a contractor’s quote they were asked to invoice, and the contractor’s Activity says so', async () => {
  setup()
  contractor('terms')
  const q = await contractorQuote()
  assert.equal((await portal.placePortalOrder(q.id)).ok, true)
  assert.match((await portal.deletePortalQuote(q.id)).error, /asked Crazy Seal to invoice this order/)
  const mailBefore = globalThis.__cs.mail.length
  assert.equal((await admin.deleteQuoteAsStaff(q.id)).ok, true)
  assert.equal(await getQuote(q.id), null)
  assert.equal(globalThis.__cs.mail.length, mailBefore, 'nobody is emailed')
  const line = db().tables.contractor_activity.at(-1)
  assert.equal(line.action, 'delete')
  assert.equal(line.actor_role, 'crazy_seal')
  assert.match(line.summary, new RegExp(`^Ann \\(Crazy Seal\\) deleted quote ${q.number} `))
})

// ---------------------------------------------------------------- faults (faults.cfg)

test('HandedOffQuotesAreListed holds when the claim’s release fails: a quote left at checkout with no_access is in Needs staff', async () => {
  setup()
  const q = await publicQuote()
  globalThis.__cs.shop.refuse = 'Variant is no longer available'
  // The release write fails (supabase-js answers { data: null, error }; releaseClaim reads that as
  // "no row matched", so the replay makes it match no row).
  onceBefore(
    ({ table, op, query }) => table === 'quotes' && op === 'update' && query.payload.status === 'open' && query.payload.handoff === 'no_access',
    ({ query }) => query.filters.push(() => false),
  )
  const res = await onLink('checkout', q.token)
  assert.equal(res.status, 502)
  const after = await getQuote(q.id)
  assert.equal(after.status, 'checkout')
  assert.equal(after.handoff, 'no_access')
  assert.deepEqual(await needsStaff(), [q.number], 'in Needs staff')
  assert.match(globalThis.__cs.mail.at(-1).subject, /^Checkout failed/, 'staff were emailed')
  globalThis.__cs.shop.refuse = null
  advance(3 * 60_000)
  assert.deepEqual(await admin.createQuoteCheckout(q.id), { ok: true, message: 'Checkout created. Send the buyer the invoice link.' })
})

test('ClosedQuotesCantBePaid holds under a failed delete: cancelling waits until Shopify deletes the invoice, and staff are told', async () => {
  setup()
  const q = await publicQuote()
  const opened = await onLink('checkout', q.token)
  globalThis.__cs.shop.deleteFails = true
  const res = await admin.cancelQuote(q.id, 'Buyer went elsewhere')
  assert.equal(res.ok, false)
  assert.match(res.error, /couldn’t be closed, so nothing was changed/)
  const after = await getQuote(q.id)
  assert.equal(after.status, 'checkout', 'not cancelled while its invoice can still be paid')
  assert.equal(after.shopify_draft_order_id, draftOf(opened.body.url).id, 'still pointing at the draft')
  assert.equal(after.invoice_url, opened.body.url, 'nothing changed')
  assert.match(globalThis.__cs.mail.at(-1).subject, /Shopify invoice couldn’t be deleted/)
  assert.match(events('checkout').at(-1).summary, /couldn’t be deleted .*so nothing was changed \(cancelled\) and the quote keeps its invoice/)
  // Shopify answers again: the cancel goes through, the invoice deleted first.
  globalThis.__cs.shop.deleteFails = false
  assert.equal((await admin.cancelQuote(q.id, 'Buyer went elsewhere')).ok, true)
  assert.equal(liveDrafts().length, 0)
  assert.deepEqual([(await getQuote(q.id)).status, (await getQuote(q.id)).shopify_draft_order_id], ['cancelled', null])
})

test('a closed quote still pointing at a draft (from before the merge) is listed in Needs staff, and Close old checkout closes it', async () => {
  setup()
  const q = await publicQuote()
  const opened = await onLink('checkout', q.token)
  Object.assign(globalThis.__cs.db.tables.quotes.find((r) => r.id === q.id), { status: 'cancelled', invoice_url: null })
  assert.deepEqual(await needsStaff(), [q.number])
  assert.deepEqual(await admin.closeOldCheckout(q.id), { ok: true, message: 'Old checkout closed' })
  assert.equal(liveDrafts().length, 0)
  assert.throws(() => pay(draftOf(opened.body.url).id), /no longer exists/)
  assert.deepEqual(await needsStaff(), [])
})

test('OldInvoicesCantBePaid and OneInvoiceAtATime hold when Shopify’s delete fails: the reprice waits, so there is never a second invoice', async () => {
  setup()
  const q = await publicQuote()
  const first = await onLink('checkout', q.token)
  globalThis.__cs.shop.deleteFails = true
  setOffer(5)
  const res = await admin.repriceQuoteAsStaff(q.id)
  assert.equal(res.ok, false)
  assert.match(res.error, /couldn’t be closed, so nothing was changed/)
  const now = await getQuote(q.id)
  assert.equal(now.revision, 1, 'not repriced')
  assert.equal(now.shopify_draft_order_id, draftOf(first.body.url).id)
  const again = await onLink('checkout', q.token)
  assert.equal(again.status, 200)
  assert.equal(again.body.url, first.body.url, 'the same invoice, never a second one beside it')
  assert.equal(liveDrafts().length, 1)
  // Paying the one invoice pays the current revision.
  orderArrives(pay(draftOf(first.body.url).id))
  const after = await getQuote(q.id)
  assert.equal(after.status, 'ordered')
  assert.equal(after.revision, 1)
})

test('a completed invoice whose payment is still pending doesn’t mark the quote ordered: the change waits, and the order closes it once paid (merge review)', async () => {
  setup()
  const q = await publicQuote()
  const opened = await onLink('checkout', q.token)
  const order = pay(draftOf(opened.body.url).id, { financialStatus: 'PENDING' })
  setOffer(5)
  const res = await admin.repriceQuoteAsStaff(q.id)
  assert.equal(res.ok, false)
  assert.match(res.error, /isn’t paid yet, so nothing was changed/)
  let now = await getQuote(q.id)
  assert.notEqual(now.status, 'ordered', 'not ordered while the payment is pending')
  assert.equal(now.shopify_draft_order_id, draftOf(opened.body.url).id, 'still pointing at the draft, so no second invoice opens')
  // The order reaches the store copy unpaid: noted, not linked. Then Shopify shows it paid.
  orderArrives(order)
  assert.notEqual((await getQuote(q.id)).status, 'ordered')
  assert.equal(events('order_unmatched').length, 1)
  order.financialStatus = 'PAID'
  orderArrives(order)
  now = await getQuote(q.id)
  assert.equal(now.status, 'ordered')
  assert.equal(now.shopify_order_id, order.id)
})

test('a test order never marks a quote ordered, whichever way it is found (merge review)', async () => {
  setup()
  const q = await publicQuote()
  const opened = await onLink('checkout', q.token)
  const order = pay(draftOf(opened.body.url).id, { test: true })
  globalThis.__cs.admin = STAFF_A
  assert.equal((await admin.cancelQuote(q.id, 'Testing the store')).ok, false)
  orderArrives(order)
  assert.notEqual((await getQuote(q.id)).status, 'ordered')
})

test('with closing on, the page-load sweep leaves a draft Shopify refused alone for half an hour; the daily job still retries it (merge review)', async () => {
  setup()
  closeEndedOffers()
  const q = await publicQuote()
  await onLink('checkout', q.token)
  await runAfter()
  globalThis.__cs.shop.deleteFails = true
  advance(73 * HOUR)
  const failures = () => events('checkout').filter((e) => e.data?.retire_failed).length
  await onLink('checkout', q.token)
  await runAfter()
  assert.equal(failures(), 1, 'the sweep tried once')
  advance(2 * 60_000)
  await onLink('checkout', q.token)
  await runAfter()
  assert.equal(failures(), 1, 'a couple of minutes later the sweep skips it')
  assert.equal((await runQuoteFollowups()).closed, 0)
  assert.equal(failures(), 2, 'the daily job still tries it')
  globalThis.__cs.shop.deleteFails = false
  advance(31 * 60_000)
  await onLink('checkout', q.token)
  await runAfter()
  assert.equal(liveDrafts().length, 0, 'half an hour on, the sweep closes it')
})

// ---------------------------------------------------------------- questions (questions.cfg)

test('OrderedMeansAnOrderStands holds: a cancelled or deleted order cancels its quote, which can be reopened', async () => {
  setup()
  const q = await publicQuote()
  const opened = await onLink('checkout', q.token)
  const order = pay(draftOf(opened.body.url).id)
  orderArrives(order)
  assert.equal((await getQuote(q.id)).status, 'ordered')
  orderArrives(order, { cancelled: true })
  const after = await getQuote(q.id)
  assert.equal(after.status, 'cancelled')
  assert.equal(after.shopify_order_id, null)
  assert.match(events('order_cancelled').at(-1).summary, /was cancelled in Shopify, so the quote is cancelled/)
  assert.deepEqual(await admin.reopenQuote(q.id), { ok: true, message: 'Reopened' })
  // Deleted, the same way.
  const q2 = await publicQuote()
  const opened2 = await onLink('checkout', q2.token)
  const order2 = pay(draftOf(opened2.body.url).id)
  orderArrives(order2)
  orderDeleted(order2)
  assert.equal((await getQuote(q2.id)).status, 'cancelled')
  // An order that reaches the copy already cancelled doesn't mark a quote ordered.
  const q3 = await publicQuote()
  const opened3 = await onLink('checkout', q3.token)
  orderArrives(pay(draftOf(opened3.body.url).id), { cancelled: true })
  assert.equal((await getQuote(q3.id)).status, 'checkout')
})

test('OrderedMeansAnOrderStands holds: with a second order standing, the quote moves to it', async () => {
  setup()
  const q = await publicQuote()
  const opened = await onLink('checkout', q.token)
  const order = pay(draftOf(opened.body.url).id)
  orderArrives(order)
  // A second order for the same quote (the buyer paid twice; staff refund the first).
  const second = { id: 'gid://shopify/Order/2002', name: '#2002', customAttributes: [{ key: 'cs_quote', value: q.id }], total: order.total, createdAt: new Date().toISOString() }
  orderArrives(second)
  assert.equal(events('duplicate_order').length, 1)
  orderArrives(order, { cancelled: true })
  const after = await getQuote(q.id)
  assert.equal(after.status, 'ordered')
  assert.equal(after.shopify_order_id, second.id)
})

test('SpecialistRequestsStayWithStaff holds: filling in the phone keeps a specialist request in Needs staff', async () => {
  setup()
  const q = await publicQuote({ phone: null })
  assert.equal(q.handoff, 'incomplete')
  assert.equal((await onLink('specialist', q.token, { message: 'Is this enough for two coats?' })).status, 200)
  assert.equal((await getQuote(q.id)).handoff, 'specialist')
  assert.deepEqual(await needsStaff(), [q.number])
  assert.equal((await onLink('info', q.token, { phone: '205-555-0100' })).status, 200)
  assert.equal((await getQuote(q.id)).handoff, 'specialist')
  assert.deepEqual(await needsStaff(), [q.number])
  // The buyer's own refresh keeps it too; staff opening checkout clears it.
  advance(73 * HOUR)
  assert.equal((await onLink('refresh', q.token)).status, 200)
  assert.equal((await getQuote(q.id)).handoff, 'specialist')
  assert.equal((await admin.createQuoteCheckout(q.id)).ok, true)
  assert.equal((await getQuote(q.id)).handoff, null)
})

test('SpecialistRequestsStayWithStaff holds: a specialist request made while a checkout fails keeps its handoff', async () => {
  setup()
  const q = await publicQuote()
  globalThis.__cs.shop.refuse = 'Variant is no longer available'
  // 1-2. The buyer checks out and the claim lands; 3. while Shopify answers, they also ask for a
  // specialist (another tab); 4. Shopify refuses, and the failed checkout gives the claim back.
  globalThis.__cs.shop.beforeCreate = async () => {
    globalThis.__cs.shop.beforeCreate = null
    assert.equal((await onLink('specialist', q.token, { message: 'Call me first' })).status, 200)
  }
  assert.equal((await onLink('checkout', q.token)).status, 502)
  const after = await getQuote(q.id)
  assert.equal(after.handoff, 'specialist', 'not replaced by no_access')
  assert.equal(after.status, 'open', 'the claim is still given back')
  assert.deepEqual(await needsStaff(), [q.number])
  // 5. The buyer refreshes after the offer ends: still with staff.
  advance(73 * HOUR)
  globalThis.__cs.shop.refuse = null
  assert.equal((await onLink('refresh', q.token)).status, 200)
  assert.equal((await getQuote(q.id)).handoff, 'specialist')
})

test('OrderedMeansAnOrderStands holds: a quote reopened after its order was cancelled starts a new checkout and stays open', async () => {
  setup()
  const q = await publicQuote()
  const opened = await onLink('checkout', q.token)
  const order = pay(draftOf(opened.body.url).id)
  orderArrives(order)
  orderArrives(order, { cancelled: true })
  const cancelled = await getQuote(q.id)
  assert.equal(cancelled.status, 'cancelled')
  assert.equal(cancelled.shopify_draft_order_id, null, 'the paid draft is forgotten')
  assert.deepEqual(await admin.reopenQuote(q.id), { ok: true, message: 'Reopened' })
  const again = await onLink('checkout', q.token)
  assert.equal(again.status, 200)
  assert.notEqual(again.body.url, opened.body.url, 'a new invoice, not the paid one')
  // The offer ends; the buyer's refresh reprices it, and it doesn't snap back to the cancelled order.
  advance(73 * HOUR)
  assert.equal((await onLink('refresh', q.token)).status, 200)
  const after = await getQuote(q.id)
  assert.equal(after.status, 'open')
  assert.equal(after.shopify_order_id, null)
})

test('still: a late payment the sweep finds before the order arrives is noted for staff too', async () => {
  setup()
  const q = await publicQuote()
  const opened = await onLink('checkout', q.token)
  advance(73 * HOUR)
  const order = pay(draftOf(opened.body.url).id)
  // The sweep runs before the order reaches the store copy: it finds the draft paid.
  assert.equal(await closeEndedCheckouts(), 0)
  const now = await getQuote(q.id)
  assert.equal(now.status, 'ordered')
  assert.equal(now.shopify_order_id, order.id)
  assert.ok(events('checkout').some((e) => e.data?.paid_after_offer), 'paid after the offer ended, noted')
  orderArrives(order)
  assert.equal(events('checkout').filter((e) => e.data?.paid_after_offer).length, 1, 'once')
})
