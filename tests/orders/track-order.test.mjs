// "Track your order" (/api/orders/track/): an order number and the email on that order open the
// order's page. Nothing in the answer, its status or the limits says whether an order number exists
// or whose it is.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, post } from '../helpers.mjs'
import { lineItemRowsFor, orderNode, orderRowFor, ORDER_ID } from './fixtures.mjs'

process.env.NEXT_PUBLIC_SITE_URL = 'https://crazyseal.com'
process.env.PDF_SECRET = 'test-pdf-secret'
process.env.TURNSTILE_SECRET_KEY = 'x'

const { POST } = await import('@/app/api/orders/track/route')
const { verifyOrderPageToken } = await import('@/lib/orders/links')
const { contactMatches, parseOrderNumber, phoneKey, NO_MATCH_ANSWER, NO_MATCH_PHONE_ANSWER } = await import('@/lib/orders/lookup')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')
const { resetPublishedContacts } = await import('@/lib/orders/lookup')

function world() {
  resetLocalRateLimits()
  resetPublishedContacts()
  const node = orderNode()
  const sam = orderRowFor(orderNode({ email: 'sam@example.com', phone: '+12125550111' }))
  const other = {
    ...sam,
    shopify_id: 'gid://shopify/Order/2',
    legacy_resource_id: '2',
    number: 7174,
    name: '#7174',
    shipping_address: { ...sam.shipping_address, phone: '212-555-0111' },
    billing_address: { ...sam.billing_address, phone: '212-555-0111' },
  }
  return setup({ tables: { shopify_orders: [orderRowFor(node), other], shopify_order_line_items: lineItemRowsFor(node), rate_limits: [] } })
}

const track = (body, opts) => post(POST, '/api/orders/track/', { turnstile_token: 'ok', ...body }, opts)

test('the order number and its email open the order page', async () => {
  world()
  for (const order of ['7173', '#7173', ' #7173 ', 'Order #7173']) {
    const res = await track({ order, email: 'Dana.Lopez@Example.com ' })
    assert.equal(res.status, 200, order)
    const body = await res.json()
    assert.equal(body.found, true, order)
    const url = new URL(body.url, 'https://crazyseal.com')
    assert.equal(url.pathname, `/order-status/${ORDER_ID}/`)
    assert.ok(verifyOrderPageToken(ORDER_ID, url.searchParams.get('t')))
  }
})

test('no such order and the wrong email get exactly the same answer', async () => {
  world()
  const answers = []
  for (const body of [
    { order: '7173', email: 'someone@example.com' }, // a real order, the wrong email
    { order: '9999', email: 'dana.lopez@example.com' }, // no such order
    { order: '7174', email: 'dana.lopez@example.com' }, // someone else's order, Dana's email
  ]) {
    const res = await track(body)
    answers.push({ status: res.status, body: await res.text() })
  }
  assert.ok(answers.every((a) => a.status === 200))
  assert.equal(new Set(answers.map((a) => a.body)).size, 1, 'one answer for all three')
  assert.deepEqual(JSON.parse(answers[0].body), { found: false, message: NO_MATCH_ANSWER })
})

test('a dealer’s or contractor’s order is never found here, even with the right email: the same "no match"', async () => {
  const cases = {
    'the Shopify customer is tagged a dealer': (db) => db.tables.shopify_customers.push({ shopify_id: 'gid://shopify/Customer/1', is_dealer: true }),
    'the customer is linked to a contractor': (db) => db.tables.contractors.push({ id: 'c1', shopify_customer_ids: ['gid://shopify/Customer/1'], email: null, phone: null }),
    'the customer has a Pro account': (db) => db.tables.pro_users.push({ id: 'u1', email: 'someone.else@example.com', shopify_customer_id: 'gid://shopify/Customer/1' }),
    'the order’s email has a Pro account': (db) => db.tables.pro_users.push({ id: 'u1', email: 'dana.lopez@example.com', shopify_customer_id: null }),
    'the email typed is a contractor’s published one': (db) => db.tables.contractors.push({ id: 'c2', shopify_customer_ids: [], email: 'Dana.Lopez@example.com', phone: '805-555-0142' }),
  }
  for (const [name, make] of Object.entries(cases)) {
    const db = world()
    db.tables.shopify_customers ??= []
    db.tables.contractors ??= []
    db.tables.pro_users ??= []
    make(db)
    const res = await track({ order: '7173', email: 'dana.lopez@example.com' })
    assert.deepEqual(await res.json(), { found: false, message: NO_MATCH_ANSWER }, name)
  }
  assert.match(NO_MATCH_ANSWER, /dealer or contractor\? Your orders and tracking are in your Pro Portal/)
})

test('a published contractor email is caught however many contractors there are (Supabase answers 1,000 rows at most)', async () => {
  const db = world()
  db.tables.contractors = Array.from({ length: 2500 }, (_, i) => ({ id: `c${String(i).padStart(5, '0')}`, shopify_customer_ids: [], email: `dealer${i}@example.com`, phone: null, phone_alt: null }))
  db.tables.contractors[2400].email = 'dana.lopez@example.com'
  // Play PostgREST's cap: a select from contractors never returns more than 1,000 rows.
  db.hooks.before.push(({ table, op, query }) => {
    if (table === 'contractors' && op === 'select') query.limitN = Math.min(query.limitN ?? 1000, 1000)
  })
  const res = await track({ order: '7173', email: 'dana.lopez@example.com' })
  assert.deepEqual(await res.json(), { found: false, message: NO_MATCH_ANSWER })
})

test('Crazy Seal’s own email or support number is never proof of anything', async () => {
  const db = world()
  db.tables.shopify_orders[0].email = 'orders@crazyseal.com'
  db.tables.shopify_orders[0].customer_email = 'orders@crazyseal.com'
  assert.deepEqual(await (await track({ order: '7173', email: 'orders@crazyseal.com' })).json(), { found: false, message: NO_MATCH_ANSWER })
  const { findOrderForCustomer } = await import('@/lib/orders/lookup')
  db.tables.shopify_orders[0].phone = '(800) 963-0131'
  assert.equal(await findOrderForCustomer(7173, { phone: '800-963-0131' }), null)
})

test('a bot that fills the hidden field gets the ordinary "no match", even with the right details', async () => {
  world()
  const res = await track({ order: '7173', email: 'dana.lopez@example.com', website: 'spam.example' })
  assert.deepEqual(await res.json(), { found: false, message: NO_MATCH_ANSWER })
})

test('without a Turnstile pass nothing is looked up', async () => {
  world()
  globalThis.fetch = async () => new Response(JSON.stringify({ success: false }), { headers: { 'content-type': 'application/json' } })
  const original = console.error
  console.error = () => {}
  try {
    const res = await track({ order: '7173', email: 'dana.lopez@example.com' })
    assert.equal(res.status, 403)
    assert.equal((await res.json()).url, undefined)
  } finally {
    console.error = original
  }
})

test('too many tries from one IP are refused, whether or not the orders exist', async () => {
  world()
  const statuses = []
  for (let i = 0; i < 9; i++) statuses.push((await track({ order: String(8000 + i), email: `guess${i}@example.com` })).status)
  assert.deepEqual(statuses.slice(0, 8), Array(8).fill(200))
  assert.equal(statuses[8], 429)
  // Even the right details are refused from there until the window ends.
  assert.equal((await track({ order: '7173', email: 'dana.lopez@example.com' })).status, 429)
})

test('guessing emails for one order number from many IPs is slowed too, the same for a number that does not exist', async () => {
  for (const order of ['7173', '9999']) {
    world()
    const statuses = []
    for (let i = 0; i < 11; i++) statuses.push((await track({ order, email: `guess${i}@example.com` }, { ip: `198.51.100.${i}` })).status)
    assert.deepEqual(statuses.slice(0, 10), Array(10).fill(200), order)
    assert.equal(statuses[10], 429, order)
  }
})

test('guessing order numbers for one email from many IPs is slowed too', async () => {
  world()
  const statuses = []
  for (let i = 0; i < 11; i++) statuses.push((await track({ order: String(7000 + i), email: 'dana.lopez@example.com' }, { ip: `198.51.100.${i}` })).status)
  assert.equal(statuses[10], 429)
})

test('a day’s cap per order number and per email holds when the hourly windows reset', async () => {
  world()
  const { LOOKUP_LIMITS } = await import('@/lib/orders/lookup')
  assert.equal(LOOKUP_LIMITS.orderDaily.windowSeconds, 86_400)
  // 20 tries a day against one email, spread over IPs and order numbers, then refused, even after
  // the hourly bucket would have let more through.
  const statuses = []
  for (let i = 0; i < 21; i++) {
    if (i === 10) globalThis.__cs.db.tables.rate_limits = globalThis.__cs.db.tables.rate_limits.filter((r) => !r.bucket.startsWith('order-lookup:'))
    statuses.push((await track({ order: String(7000 + i), email: 'dealer@example.com' }, { ip: `198.51.100.${i}` })).status)
  }
  assert.deepEqual(statuses.slice(0, 20), Array(20).fill(200))
  assert.equal(statuses[20], 429)
})

test('requests that fail the human check use up no tries for the order number or the email', async () => {
  world()
  const original = console.error
  console.error = () => {}
  const realFetch = globalThis.fetch
  globalThis.fetch = async () => new Response(JSON.stringify({ success: false }), { headers: { 'content-type': 'application/json' } })
  try {
    for (let i = 0; i < 15; i++) assert.equal((await track({ order: '7173', email: 'dana.lopez@example.com' }, { ip: `198.51.100.${i}` })).status, 403)
  } finally {
    globalThis.fetch = realFetch
    console.error = original
  }
  const res = await track({ order: '7173', email: 'dana.lopez@example.com' }, { ip: '203.0.113.50' })
  assert.equal(res.status, 200)
  assert.equal((await res.json()).found, true, 'the customer can still look their order up')
})

test('what the form says about a badly typed order number or email names the field, not the order', async () => {
  world()
  assert.equal((await track({ order: 'abc', email: 'dana.lopez@example.com' })).status, 400)
  assert.equal((await track({ order: '7173', email: 'not an email' })).status, 400)
})

test('order numbers, phone numbers and contact matching', () => {
  assert.equal(parseOrderNumber('#7173'), 7173)
  assert.equal(parseOrderNumber('order no. 7173'), 7173)
  assert.equal(parseOrderNumber(7173), 7173)
  for (const bad of ['', '0', '#', '7173a', '71 73', '-7173', '1234567890', null, {}]) assert.equal(parseOrderNumber(bad), null, String(bad))
  assert.equal(phoneKey('+1 (805) 555-0142'), '8055550142')
  assert.equal(phoneKey('555-0142'), null, 'too short to identify anyone')
  for (const placeholder of ['000-000-0000', '(555) 555-5555', '123-456-7890', '987-654-3210', '1-111-111-1111']) assert.equal(phoneKey(placeholder), null, placeholder)
  const order = orderRowFor(orderNode())
  assert.ok(contactMatches(order, { email: 'DANA.LOPEZ@example.com' }))
  assert.ok(contactMatches(order, { phone: '813.555.0199' }), 'the order phone')
  assert.ok(contactMatches(order, { phone: '1-805-555-0142' }), 'the shipping address phone')
  assert.ok(!contactMatches(order, { email: 'dana.lopez@example.co' }))
  assert.ok(!contactMatches(order, { email: '' }))
  assert.ok(!contactMatches(order, { phone: '0142' }))
  assert.ok(!contactMatches({ ...order, email: null, customer_email: null }, { email: '' }), 'an order with no email never matches an empty one')
})

// Crazy Curtis's "Track my order" (the site chat) uses the same check, with the email or the phone
// on the order, and asks for the order in short (`detail`) to show it right in the chat.

test('Curtis: the phone on the order works too, and the order card has the boxes but no prices, address, email or phone', async () => {
  world()
  for (const phone of ['(805) 555-0142', '813.555.0199']) {
    const res = await track({ order: '#7173', phone, detail: true })
    assert.equal(res.status, 200, phone)
    const body = await res.json()
    assert.equal(body.found, true, phone)
    assert.equal(new URL(body.url, 'https://crazyseal.com').pathname, `/order-status/${ORDER_ID}/`)
    assert.equal(body.order.order, '#7173')
    assert.equal(body.order.boxes, 2)
    assert.deepEqual(
      body.order.shipments.map((s) => s.tracking.map((t) => t.number)),
      [['549519423899'], ['549519423903']],
    )
    assert.ok(body.order.separate_boxes_notice, 'two boxes: the separate-boxes notice')
    const text = JSON.stringify(body.order)
    // (A carrier scan can name a town, as on the order page; the street, the name and the contact details never show.)
    for (const secret of ['dana', 'Dana', 'Lopez', '12 Bay', '93065', '555-0142', '555-0199', '455.17', '300.00', '28.17']) {
      assert.ok(!text.includes(secret), `the card leaves out ${secret}`)
    }
  }
})

test('Curtis: without `detail` the answer is only the page address, as on /track-order/', async () => {
  world()
  const body = await (await track({ order: '7173', email: 'dana.lopez@example.com' })).json()
  assert.deepEqual(Object.keys(body).sort(), ['found', 'url'])
})

test('Curtis: a wrong phone, a number that doesn’t exist and someone else’s order all get one phone "no match"', async () => {
  world()
  const answers = []
  for (const body of [
    { order: '7173', phone: '(805) 555-0100' },
    { order: '9999', phone: '(805) 555-0142' },
    { order: '7174', phone: '(805) 555-0142', detail: true },
  ]) {
    const res = await track(body)
    answers.push({ status: res.status, body: await res.text() })
  }
  assert.ok(answers.every((a) => a.status === 200))
  assert.equal(new Set(answers.map((a) => a.body)).size, 1)
  assert.deepEqual(JSON.parse(answers[0].body), { found: false, message: NO_MATCH_PHONE_ANSWER })
  // The bot's answer is the same as anyone's.
  const bot = await track({ order: '7173', phone: '(805) 555-0142', website: 'spam.example' })
  assert.deepEqual(await bot.json(), { found: false, message: NO_MATCH_PHONE_ANSWER })
})

test('Curtis: a phone number too short or made up to identify anyone is asked for again, and costs no tries', async () => {
  world()
  for (const phone of ['555-0142', '(555) 555-5555', '', 'call me']) {
    const res = await track({ order: '7173', phone })
    assert.equal(res.status, 400, phone)
    assert.match((await res.json()).error, /email address or phone number/)
  }
  const ok = await track({ order: '7173', phone: '805-555-0142' })
  assert.equal((await ok.json()).found, true)
})
