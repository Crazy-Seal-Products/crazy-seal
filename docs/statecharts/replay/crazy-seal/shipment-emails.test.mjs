// Replays the ShipmentEmails model's paths (docs/statecharts/shipment-emails) on Crazy Seal's real
// code: queueShipmentEmails (src/lib/orders/shipment-email.ts) as the refresh calls it, and the real
// Shopify webhook route (src/app/api/shopify/webhooks/route.ts), against the fake database of
// tests/helpers.mjs, whose order_shipment_notice plays 062's function whole (the SQL holds a
// per-order lock), and a fake Shopify that answers with whatever copy of the order a step needs.
// No real email: the outbox rows are what would be sent.
//
// A race is played by holding one reader's call to order_shipment_notice until another reader has
// finished, in the order of the model's trace. Each test asserts a rule; the two about a box voided
// and made again with the same tracking number failed on bc78356d (two emails about one box) and
// pass with the fix that claims a fresh box's twins (Fixed = TRUE in the model).
// Run with: node --import ./shipment-emails.register.mjs --test shipment-emails.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { setup, request } from '../../../../tests/helpers.mjs'
import { box, BOX_1, BOX_2, ORDER_ID, orderNode, shopifyFetch, upsertShopifyOrders } from '../../../../tests/orders/fixtures.mjs'

process.env.NEXT_PUBLIC_SITE_URL = 'https://crazyseal.com'
process.env.PDF_SECRET = 'replay-pdf-secret'
process.env.SHOPIFY_WEBHOOK_SECRET = 'whsec-replay'
process.env.SHOPIFY_STORE_DOMAIN = 'test.myshopify.com'
process.env.SHOPIFY_CLIENT_ID = 'id'
process.env.SHOPIFY_CLIENT_SECRET = 'secret'
for (const name of ['GMAIL_CLIENT_ID', 'GMAIL_CLIENT_SECRET', 'GMAIL_REFRESH_TOKEN']) process.env[name] = 'set'
delete process.env.EMAIL_CAPTURE_DIR

const { POST: webhook } = await import('@/app/api/shopify/webhooks/route')
const { queueShipmentEmails, queueShipmentEmailsQuietly, REFRESH_SETTLE_MS } = await import('@/lib/orders/shipment-email')

const BOX_3 = 'gid://shopify/Fulfillment/6526495000003'
const T = '549519424233'
const U = '549519423903'
const ago = (ms) => new Date(Date.now() - ms).toISOString()
const voided = (b) => ({ ...b, status: 'CANCELLED', displayStatus: 'CANCELED' })

/** The fake database and Shopify; `shopify.order` is what Shopify answers now (a function may throw: Shopify down). */
function world() {
  process.env.SHIPMENT_EMAILS_FROM = '2026-12-01T00:00:00Z'
  const shopify = { order: () => null }
  const db = setup({
    tables: { shopify_orders: [], shopify_order_line_items: [], shopify_sync_state: [], outbox: [], order_shipment_notices: [], rate_limits: [] },
    unique: { outbox: [['dedupe_key']] },
    functions: { upsert_shopify_orders: upsertShopifyOrders },
    fetch: shopifyFetch(() => shopify.order()),
  })
  return { db, shopify }
}

/** The "on its way" emails queued that give this tracking number. */
const emailsAbout = (db, number) => db.tables.outbox.filter((r) => r.topic === 'order.shipment_on_its_way' && String(r.payload?.html ?? '').includes(number))

/** Holds the first call to order_shipment_notice that matches until released. */
function holdNotice(db, match) {
  let arrived, release
  const reached = new Promise((r) => (arrived = r))
  const gate = new Promise((r) => (release = r))
  let armed = true
  db.hooks.before.push(async ({ table, query }) => {
    if (armed && table === 'rpc:order_shipment_notice' && match(query.args)) {
      armed = false
      arrived()
      await gate
    }
  })
  return { reached, release }
}

const sign = (body) => createHmac('sha256', 'whsec-replay').update(body, 'utf8').digest('base64')
const hook = (topic, payload) => {
  const body = JSON.stringify(payload)
  return webhook(request('/api/shopify/webhooks/', { method: 'POST', body, origin: null, headers: { 'x-shopify-topic': topic, 'x-shopify-hmac-sha256': sign(body), 'content-type': 'application/json' } }))
}

async function quietly(fn) {
  const original = console.error
  console.error = () => {}
  try {
    return await fn()
  } finally {
    console.error = original
  }
}

// Box F1 (tracking T) ships; Thermo voids it and makes the same box again as F3, with the same number.
const f1 = box(BOX_1, { number: T, createdAt: ago(10 * 60_000) })
const beforeVoid = orderNode({ boxes: [f1] })
const afterVoid = orderNode({ boxes: [voided(f1), box(BOX_3, { number: T, createdAt: ago(5 * 60_000) })] })

test('OnePerTrackingNumber: two readers whose copies straddle a box voided and made again with its number send one email (failed on bc78356d)', async () => {
  // The model's shortest trace (today.cfg, 9 steps): reader A read the order before the void, reader
  // B after it. Both look at what's covered before either claims anything; then A claims F1 and B
  // claims F3. On bc78356d each claim is of a box nobody had claimed, so both emails go: two emails
  // with tracking number T.
  const { db } = world()
  const b = holdNotice(db, (args) => args.p_fulfillments.includes(BOX_3))
  const readerB = queueShipmentEmails(afterVoid)
  await b.reached
  const a = await queueShipmentEmails(beforeVoid)
  assert.equal(a.length, 1, 'A emails about F1')
  b.release()
  await readerB
  assert.equal(emailsAbout(db, T).length, 1, 'one email gives tracking number T')
  assert.equal(db.tables.outbox.length, 1)
})

test('OnePerTrackingNumber: a webhook whose second read of the order fails uses its first copy, after a refresh already emailed about the remade box (failed on bc78356d)', async () => {
  // The same break without two readers at once, through the real webhook route. F1 shipped a
  // moment ago, so the webhook waits for the burst to settle. Meanwhile Thermo voids F1 and makes
  // it again as F3; a refresh (REFRESH_SETTLE_MS) emails about F3. Then the webhook's second read
  // of the order fails (Shopify busy), so it goes on with its first copy, from before the void.
  const { db, shopify } = world()
  const justShipped = box(BOX_1, { number: T, createdAt: ago(60_000 - 60) })
  shopify.order = () => orderNode({ boxes: [justShipped] })
  assert.equal((await hook('fulfillments/create', { id: 6526493655110, order_id: Number(ORDER_ID) })).status, 200)
  const waiting = globalThis.__cs.after.splice(0)
  assert.equal(waiting.length, 1, 'the email waits for the burst')

  const remade = orderNode({ boxes: [voided(justShipped), box(BOX_3, { number: T, createdAt: ago(50_000) })] })
  shopify.order = () => remade
  assert.equal((await queueShipmentEmailsQuietly(remade, { settleMs: REFRESH_SETTLE_MS })).length, 1, 'the refresh emails about F3')

  shopify.order = () => {
    throw new Error('Shopify answered 503')
  }
  await quietly(() => Promise.all(waiting.map((task) => task())))
  assert.equal(emailsAbout(db, T).length, 1, 'one email gives tracking number T')
})

test('OnePerTrackingNumber holds: one box Shopify split into two fulfillments, read by two readers at once, is one email', async () => {
  // today-split.cfg: reader A read the order with only F1; reader B with F1 and its twin F2 (same
  // number). B's call is held until A claimed F1: B's is then "taken", it looks again, and F2's number
  // is already told.
  const { db } = world()
  const one = box(BOX_1, { number: T })
  const twin = box(BOX_2, { number: T })
  const b = holdNotice(db, (args) => args.p_fulfillments.includes(BOX_2))
  const readerB = queueShipmentEmails(orderNode({ boxes: [one, twin] }))
  await b.reached
  assert.equal((await queueShipmentEmails(orderNode({ boxes: [one] }))).length, 1)
  b.release()
  assert.deepEqual(await readerB, [], 'B sends nothing')
  assert.equal(emailsAbout(db, T).length, 1)
})

test('OnePerShipment and NewNumberSendsNothing: a webhook and a refresh at once, and a tracking number changed afterwards, send one email', async () => {
  // today-tracking.cfg: F1 ships with no tracking (nothing to send), gets T (one email, whoever
  // claims it first), then its number changes to U: the box was already emailed about, so nothing.
  const { db, shopify } = world()
  shopify.order = () => orderNode({ boxes: [box(BOX_1, { number: null })] })
  await hook('fulfillments/create', { id: 6526493655110, order_id: Number(ORDER_ID) })
  await Promise.all(globalThis.__cs.after.splice(0).map((task) => task()))
  assert.equal(db.tables.outbox.length, 0, 'no tracking number yet: nothing to send')

  const tracked = orderNode({ boxes: [box(BOX_1, { number: T })] })
  shopify.order = () => tracked
  const refresh = holdNotice(db, () => true)
  const fromRefresh = queueShipmentEmailsQuietly(tracked, { settleMs: REFRESH_SETTLE_MS })
  await refresh.reached
  await hook('fulfillments/update', { id: 6526493655110, order_id: Number(ORDER_ID) })
  await Promise.all(globalThis.__cs.after.splice(0).map((task) => task()))
  refresh.release()
  await fromRefresh
  assert.equal(emailsAbout(db, T).length, 1, 'one email, from whichever claimed F1 first')

  shopify.order = () => orderNode({ boxes: [box(BOX_1, { number: U })] })
  await hook('fulfillments/update', { id: 6526493655110, order_id: Number(ORDER_ID) })
  await Promise.all(globalThis.__cs.after.splice(0).map((task) => task()))
  assert.equal(emailsAbout(db, U).length, 0, 'the new number sends nothing: the box was told')
  assert.equal(db.tables.outbox.length, 1)
})
