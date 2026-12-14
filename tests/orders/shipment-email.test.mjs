// "Your order is on its way": once per box, however many webhooks, refreshes and retries see it; one
// email for a burst of boxes; off until SHIPMENT_EMAILS_FROM; never about old, test or cancelled
// orders; and nothing sent twice when the outbox can't be written. No real email: the fake transport
// records what would have gone.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { setup, request, runAfter, mail } from '../helpers.mjs'
import { box, BOX_1, BOX_2, ORDER_GID, ORDER_ID, orderNode, shopifyFetch, upsertShopifyOrders } from './fixtures.mjs'

process.env.NEXT_PUBLIC_SITE_URL = 'https://crazyseal.com'
process.env.PDF_SECRET = 'test-pdf-secret'
process.env.SHOPIFY_WEBHOOK_SECRET = 'whsec-test'
process.env.SHOPIFY_STORE_DOMAIN = 'test.myshopify.com'
process.env.SHOPIFY_CLIENT_ID = 'id'
process.env.SHOPIFY_CLIENT_SECRET = 'secret'
for (const name of ['GMAIL_CLIENT_ID', 'GMAIL_CLIENT_SECRET', 'GMAIL_REFRESH_TOKEN']) process.env[name] = 'set'
delete process.env.EMAIL_CAPTURE_DIR

const { POST: webhook } = await import('@/app/api/shopify/webhooks/route')
const { queueShipmentEmails, shipmentEmail, shipmentEmailPlan, shipmentEmailNotes, SHIPMENT_EMAIL_TOPIC } = await import('@/lib/orders/shipment-email')
const { deliverDue } = await import('@/lib/outbox')
const { shipmentsFromFulfillments } = await import('@/lib/orders/shipments')
const { verifyOrderPageToken } = await import('@/lib/orders/links')

const ON = '2026-12-01T00:00:00Z'
const ago = (ms) => new Date(Date.now() - ms).toISOString()

function world({ node = orderNode(), notices = true, outbox = true } = {}) {
  process.env.SHIPMENT_EMAILS_FROM = ON
  let current = node
  const db = setup({
    tables: { shopify_orders: [], shopify_order_line_items: [], shopify_sync_state: [], outbox: [], order_shipment_notices: [], rate_limits: [] },
    unique: { outbox: [['dedupe_key']] },
    functions: { upsert_shopify_orders: upsertShopifyOrders },
    fetch: shopifyFetch(() => current),
  })
  if (!notices) {
    delete db.functions.order_shipment_notice
    db.hooks.before.push(({ table, query }) => {
      if (table === 'order_shipment_notices') query.failWith = { code: 'PGRST205', message: "Could not find the table 'public.order_shipment_notices' in the schema cache" }
    })
  }
  if (!outbox) {
    db.hooks.before.push(({ table, op, query }) => {
      if (table === 'outbox' && op !== 'select') query.failWith = { code: '42P01', message: 'relation "outbox" does not exist' }
    })
  }
  return { db, set: (n) => (current = n) }
}

const sign = (body) => createHmac('sha256', 'whsec-test').update(body, 'utf8').digest('base64')
const hook = (topic, payload) => {
  const body = JSON.stringify(payload)
  return webhook(request('/api/shopify/webhooks/', { method: 'POST', body, origin: null, headers: { 'x-shopify-topic': topic, 'x-shopify-hmac-sha256': sign(body), 'content-type': 'application/json' } }))
}
const sent = () => mail().filter((m) => /is on its way/.test(m.subject))

async function quietly(fn) {
  const original = console.error
  console.error = () => {}
  try {
    return await fn()
  } finally {
    console.error = original
  }
}

test('a shipped order webhook emails the customer once, about both boxes, with their tracking and order page', async () => {
  const { db } = world()
  assert.equal((await hook('orders/fulfilled', { id: Number(ORDER_ID) })).status, 200)
  await runAfter()
  const emails = sent()
  assert.equal(emails.length, 1)
  const [email] = emails
  assert.equal(email.to, 'dana.lopez@example.com')
  assert.equal(email.subject, 'Your Crazy Seal order #7173 is on its way')
  assert.match(email.html, /Hi Dana,/)
  assert.match(email.html, /<p style="[^"]*font-weight:bold;[^"]*">Your order may arrive in more than one box, on different days\.<\/p>/, 'the notice, in bold')
  for (const number of ['549519423899', '549519423903']) assert.ok(email.html.includes(`https://www.fedex.com/fedextrack/?trknbr=${number}`), number)
  const page = /href="(https:\/\/crazyseal\.com\/order-status\/[^"]+)"/.exec(email.html)?.[1]?.replace(/&amp;/g, '&')
  assert.ok(page, 'the order page link')
  const url = new URL(page)
  assert.equal(url.pathname, `/order-status/${ORDER_ID}/`)
  assert.ok(verifyOrderPageToken(ORDER_ID, url.searchParams.get('t')))
  assert.match(email.html, /In this box: 5 × Crazy Seal \(1 Gallon \/ White\)/)
  // Claimed, and marked sent in the outbox.
  assert.deepEqual(db.tables.order_shipment_notices.map((n) => n.fulfillment_id).sort(), [BOX_1, BOX_2].sort())
  assert.equal(db.tables.outbox.length, 1)
  assert.equal(db.tables.outbox[0].status, 'sent')
  assert.equal(db.tables.outbox[0].topic, SHIPMENT_EMAIL_TOPIC)
})

test('the same webhook again, the other topics, a refresh, and the cron: still one email', async () => {
  const { db } = world()
  await hook('orders/fulfilled', { id: Number(ORDER_ID) })
  await hook('orders/updated', { admin_graphql_api_id: ORDER_GID })
  await hook('fulfillments/create', { id: 6526493655110, order_id: Number(ORDER_ID) })
  await hook('fulfillments/update', { id: 6526494867526, order_id: Number(ORDER_ID) })
  await runAfter()
  await hook('orders/updated', { id: Number(ORDER_ID) })
  await runAfter()
  assert.equal(await queueShipmentEmails(orderNode()).then((ids) => ids.length), 0, 'the refresh finds nothing new')
  await deliverDue()
  assert.equal(sent().length, 1)
  assert.equal(db.tables.outbox.length, 1)
})

test('webhooks for each box handled at the same moment: one email', async () => {
  const { db } = world()
  await Promise.all([
    hook('fulfillments/create', { id: 6526493655110, order_id: Number(ORDER_ID) }),
    hook('fulfillments/create', { id: 6526494867526, order_id: Number(ORDER_ID) }),
    hook('orders/fulfilled', { id: Number(ORDER_ID) }),
  ])
  await Promise.all(globalThis.__cs.after.splice(0).map((task) => task()))
  assert.equal(sent().length, 1)
  assert.equal(db.tables.outbox.length, 1)
})

test('a box shipped days later gets its own "more of your order" email, about that box only', async () => {
  const first = orderNode({ fulfillmentStatus: 'PARTIALLY_FULFILLED', unfulfilled: 2, boxes: [box(BOX_1, { number: '549519423899', createdAt: ago(2 * 86_400_000) })] })
  const { db, set } = world({ node: first })
  await hook('orders/partially_fulfilled', { id: Number(ORDER_ID) })
  await runAfter()
  assert.equal(sent().length, 1)
  assert.equal(sent()[0].subject, 'Part of your Crazy Seal order #7173 is on its way')
  assert.match(sent()[0].html, /The rest of your order ships separately/)

  set(orderNode({ boxes: [first.fulfillments[0], box(BOX_2, { number: '549519423903', createdAt: ago(5 * 60_000) })] }))
  await hook('orders/fulfilled', { id: Number(ORDER_ID) })
  await runAfter()
  const emails = sent()
  assert.equal(emails.length, 2)
  assert.equal(emails[1].subject, 'More of your Crazy Seal order #7173 is on its way')
  assert.ok(emails[1].html.includes('549519423903'))
  assert.ok(!emails[1].html.includes('549519423899'), 'not the box already emailed about')
  assert.match(emails[1].html, />Box 2</)
  assert.equal(db.tables.order_shipment_notices.length, 2)
})

test('one box Shopify split into two fulfillments is one box in the email, and a later split of an emailed box sends nothing', async () => {
  const split = orderNode({ boxes: [box(BOX_1, { number: '549519424233', items: [[3, 'Crazy Seal', '1 Gallon / White']] }), box(BOX_2, { number: '549519424233', items: [[1, 'Crazy Cloth', '324 FT']] })] })
  const { db, set } = world({ node: split })
  await hook('orders/fulfilled', { id: Number(ORDER_ID) })
  await runAfter()
  assert.equal(sent().length, 1)
  const [email] = sent()
  assert.match(email.html, /Good news: a box from your Crazy Seal order/)
  assert.equal(email.html.split('549519424233').length - 1, 2, 'the number once (its link and its label)')
  assert.match(email.html, /In this box: 3 × Crazy Seal \(1 Gallon \/ White\), 1 × Crazy Cloth \(324 FT\)/)
  assert.ok(!email.html.includes('>Box 2<'))
  // A third fulfillment for the same box turns up later: nothing new to tell.
  set(orderNode({ boxes: [...split.fulfillments, box('gid://shopify/Fulfillment/3', { number: '549519424233', createdAt: ago(5 * 60_000) })] }))
  await hook('orders/updated', { id: Number(ORDER_ID) })
  await runAfter()
  assert.equal(sent().length, 1)
  assert.equal(db.tables.outbox.length, 1)
})

test('a box voided in Shopify and made again with the same number is not emailed about twice', async () => {
  const first = orderNode({ boxes: [box(BOX_1, { number: '549519424233' })] })
  const { set } = world({ node: first })
  await hook('orders/fulfilled', { id: Number(ORDER_ID) })
  await runAfter()
  assert.equal(sent().length, 1)
  set(orderNode({ boxes: [{ ...first.fulfillments[0], status: 'CANCELLED', displayStatus: 'CANCELED' }, box(BOX_2, { number: '549519424233', createdAt: ago(5 * 60_000) })] }))
  await hook('orders/updated', { id: Number(ORDER_ID) })
  await runAfter()
  assert.equal(sent().length, 1)
})

test('before migration 062 too, a box voided and made again with the same number is not emailed about twice', async () => {
  const first = orderNode({ boxes: [box(BOX_1, { number: '549519424233' })] })
  const { set } = world({ node: first, notices: false })
  await quietly(async () => {
    await hook('orders/fulfilled', { id: Number(ORDER_ID) })
    await runAfter()
    set(orderNode({ boxes: [{ ...first.fulfillments[0], status: 'CANCELLED', displayStatus: 'CANCELED' }, box(BOX_2, { number: '549519424233', createdAt: ago(5 * 60_000) })] }))
    await hook('orders/updated', { id: Number(ORDER_ID) })
    await runAfter()
  })
  assert.equal(sent().length, 1)
})

test('a box with only a label says it is packed and labeled, not shipped', () => {
  world()
  const node = orderNode({ boxes: [box(BOX_1, { number: '1', displayStatus: 'LABEL_PRINTED' })] })
  const email = shipmentEmail(node, shipmentsFromFulfillments(node.fulfillments))
  assert.match(email.html, /is packed and labeled\. The tracking starts moving once FedEx picks it up\./)
  assert.ok(!email.html.includes('has shipped'))
  assert.equal(email.subject, 'Your Crazy Seal order #7173 is packed and ready to ship')
})

test('before migration 062, a box Shopify split in two is still one email', async () => {
  const split = orderNode({ boxes: [box(BOX_1, { number: '549519424233' }), box(BOX_2, { number: '549519424233' })] })
  const { db } = world({ node: split, notices: false })
  await quietly(async () => {
    await hook('orders/fulfilled', { id: Number(ORDER_ID) })
    await runAfter()
    await hook('orders/updated', { id: Number(ORDER_ID) })
    await runAfter()
  })
  assert.equal(sent().length, 1)
  assert.deepEqual(db.tables.outbox.map((r) => r.dedupe_key), [`order.shipment:${BOX_1}`])
})

test('boxes that only just shipped wait a minute for the rest of the burst', () => {
  world()
  const node = orderNode({ boxes: [box(BOX_1, { number: '1', createdAt: ago(20_000) }), box(BOX_2, { number: '2', createdAt: ago(5_000) })] })
  const plan = shipmentEmailPlan(node)
  assert.equal(plan.ready.length, 2)
  assert.ok(plan.waitMs > 50_000 && plan.waitMs <= 55_000, String(plan.waitMs))
})

test('no email: switched off, a test order, a cancelled one, no email address, old boxes, or no tracking yet', async () => {
  world()
  const cases = {
    'switched off': () => (delete process.env.SHIPMENT_EMAILS_FROM, orderNode()),
    'a test order': () => orderNode({ test: true }),
    'a cancelled order': () => orderNode({ cancelledAt: ago(1000) }),
    'no email address': () => ({ ...orderNode({ email: null }), customer: null }),
    'shipped before the emails were switched on': () => orderNode({ boxes: [box(BOX_1, { number: '1', createdAt: '2026-11-30T23:00:00Z' })] }),
    'shipped more than three days ago': () => orderNode({ boxes: [box(BOX_1, { number: '1', createdAt: ago(4 * 86_400_000) })] }),
    'no tracking number yet': () => orderNode({ boxes: [box(BOX_1, { createdAt: ago(10 * 60_000) })] }),
    'a cancelled box': () => orderNode({ boxes: [box(BOX_1, { number: '1', status: 'CANCELLED' })] }),
  }
  for (const [name, make] of Object.entries(cases)) {
    process.env.SHIPMENT_EMAILS_FROM = ON
    const node = make()
    assert.equal(shipmentEmailPlan(node), null, name)
    assert.deepEqual(await queueShipmentEmails(node), [], name)
  }
  assert.equal(globalThis.__cs.db.tables.outbox.length, 0)
})

test('before migration 062: one email per box, still never two for the same box', async () => {
  const { db } = world({ notices: false })
  await quietly(async () => {
    await hook('orders/fulfilled', { id: Number(ORDER_ID) })
    await runAfter()
    await hook('orders/updated', { id: Number(ORDER_ID) })
    await runAfter()
  })
  assert.equal(sent().length, 2, 'one per box')
  assert.deepEqual(db.tables.outbox.map((r) => r.dedupe_key).sort(), [`order.shipment:${BOX_1}`, `order.shipment:${BOX_2}`].sort())
})

test('after 062 is applied, boxes emailed about one by one before it are not emailed about again', async () => {
  const { db } = world({ notices: false })
  await quietly(() => queueShipmentEmails(orderNode()))
  assert.equal(db.tables.outbox.length, 2)
  // The migration lands: the claim function and the table are there now.
  const { fakeFunctions } = await import('../helpers.mjs')
  db.functions.order_shipment_notice = fakeFunctions().order_shipment_notice
  db.hooks.before.splice(1)
  assert.deepEqual(await queueShipmentEmails(orderNode()), [])
  assert.equal(db.tables.outbox.length, 2)
})

test('when the outbox cannot be written, nothing is sent (rather than risk sending twice)', async () => {
  const { db } = world({ notices: false, outbox: false })
  await quietly(async () => {
    await hook('orders/fulfilled', { id: Number(ORDER_ID) })
    await runAfter()
  })
  assert.equal(sent().length, 0)
  assert.equal(db.tables.outbox.length, 0)
})

test('a failed send is retried by the outbox, and the retry is the same single email', async () => {
  const { db } = world()
  globalThis.__cs.mailFails = true
  await quietly(async () => {
    await hook('orders/fulfilled', { id: Number(ORDER_ID) })
    await runAfter()
  })
  assert.equal(sent().length, 0)
  assert.equal(db.tables.outbox[0].status, 'pending')
  globalThis.__cs.mailFails = false
  db.tables.outbox[0].next_attempt_at = ago(1000)
  await deliverDue()
  await deliverDue()
  assert.equal(sent().length, 1)
  assert.equal(db.tables.outbox.length, 1)
})

test('what the customer typed never becomes HTML in the email', () => {
  world()
  const node = orderNode({ boxes: [box(BOX_1, { number: '1<b>2', items: [[1, '<script>x</script>', null]] })] })
  node.shippingAddress = { ...node.shippingAddress, firstName: '<img src=x onerror=alert(1)>' }
  const email = shipmentEmail(node, shipmentsFromFulfillments(node.fulfillments))
  assert.ok(!email.html.includes('<script>') && !email.html.includes('<img'))
  assert.ok(email.html.includes('&lt;script&gt;'))
})

test('the admin sees, for each box, that the customer was emailed', async () => {
  world()
  await hook('orders/fulfilled', { id: Number(ORDER_ID) })
  await runAfter()
  const notes = await shipmentEmailNotes(ORDER_GID, [BOX_1, BOX_2])
  assert.match(notes[BOX_1].label, /^Customer emailed /)
  assert.equal(notes[BOX_2].tone, 'good')
  assert.deepEqual(await shipmentEmailNotes(ORDER_GID, ['gid://shopify/Fulfillment/0']), {})
})
