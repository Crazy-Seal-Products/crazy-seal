// The customer's order page (/order-status/<id>/?t=…) for a signed link to an order that isn't in our
// copy of Shopify yet: a brand-new order whose quote order confirmation went out before the webhook
// copied it. The page copies that one order from Shopify (fetchAndUpsertOrder, the fetch staff make
// for an order not copied yet), or says it's still being set up, with Shopify's order status page
// when Shopify gives it. Never a dead end for a real order; a bad or unsigned link still gets "this
// order link doesn't work", with nothing looked up. Fake database, fake Shopify, nothing real.
import test, { mock } from 'node:test'
import assert from 'node:assert/strict'
import { setup, json } from '../helpers.mjs'
import { lineItemRowsFor, orderNode, orderRowFor, ORDER_GID, ORDER_ID, upsertShopifyOrders } from './fixtures.mjs'

process.env.NEXT_PUBLIC_SITE_URL = 'https://crazyseal.com'
process.env.PDF_SECRET = 'test-pdf-secret'
delete process.env.ORDER_PAGE_SECRET
delete process.env.ORDER_PAGE_SECRET_PREVIOUS
process.env.SHOPIFY_STORE_DOMAIN = 'test.myshopify.com'
process.env.SHOPIFY_CLIENT_ID = 'id'
process.env.SHOPIFY_CLIENT_SECRET = 'secret'
delete process.env.VERCEL

const { default: OrderStatusPage } = await import('@/app/order-status/[id]/page')
const { loadOrderPage } = await import('@/lib/orders/customer-order')
const { orderPageToken } = await import('@/lib/orders/links')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')
const { renderToStaticMarkup } = await import('react-dom/server')

const STATUS_PAGE = 'https://crazyseal.com/66529263782/orders/0a1b2c3d4e5f/authenticate?key=abc123'

/**
 * A fake Shopify: ORDER_BY_ID_QUERY answers `order()` (or fails with HTTP 500, or never answers),
 * and the order status page query answers STATUS_PAGE. Counts each.
 */
function world({ copied = [], order = () => orderNode(), orderFails = false, orderHangs = false, statusPage = STATUS_PAGE } = {}) {
  resetLocalRateLimits()
  const calls = { order: 0, status: 0 }
  const db = setup({
    tables: { shopify_orders: copied.map(orderRowFor), shopify_order_line_items: copied.flatMap(lineItemRowsFor), rate_limits: [] },
    functions: { upsert_shopify_orders: upsertShopifyOrders },
    fetch: (url, init) => {
      if (url.includes('/admin/oauth/access_token')) return json({ access_token: 'tok', expires_in: 86400 })
      if (!url.includes('/graphql.json')) return undefined
      const { query, variables } = JSON.parse(init.body)
      if (/query OrderStatusPage\b/.test(query)) {
        calls.status++
        return json({ data: { order: { id: variables.id, statusPageUrl: statusPage } } })
      }
      if (/query ShopifyOrderById\b/.test(query)) {
        calls.order++
        if (orderHangs) return new Promise(() => {})
        if (orderFails) return json({ errors: 'down' }, 500)
        return json({ data: { order: order() } })
      }
      return undefined
    },
  })
  return { db, calls }
}

/** As on Vercel, where the page may copy an order (a local run never writes to the database). */
async function deployed(fn) {
  process.env.VERCEL = '1'
  try {
    return await fn()
  } finally {
    delete process.env.VERCEL
  }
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

const open = (id, t) => OrderStatusPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve(t === undefined ? {} : { t }) })
const signed = (id = ORDER_ID) => orderPageToken(id)

test('an order already in the copy is shown as always, with no call to Shopify', async () => {
  const { calls } = world({ copied: [orderNode()] })
  const page = await loadOrderPage(ORDER_ID)
  assert.equal(page.kind, 'order')
  assert.equal(page.order.name, '#7173')
  const el = await open(ORDER_ID, signed())
  assert.equal(el.props.order.legacyId, ORDER_ID)
  assert.deepEqual(calls, { order: 0, status: 0 })
})

test('a brand-new order not copied yet is copied from Shopify on the spot and shown', async () => {
  const { db, calls } = world()
  const el = await deployed(() => open(ORDER_ID, signed()))
  assert.equal(el.props.order?.legacyId, ORDER_ID, 'the order itself, not a dead end')
  assert.equal(el.props.order.items.length, 2)
  assert.equal(calls.order, 1, 'one fetch of that one order')
  assert.equal(calls.status, 0, 'Shopify’s page isn’t needed')
  // Written through upsert_shopify_orders like every other copy, so the next view reads it.
  assert.equal(db.rows('shopify_orders').length, 1)
  assert.equal(db.rows('shopify_orders')[0].shopify_id, ORDER_GID)
  assert.equal((await loadOrderPage(ORDER_ID)).kind, 'order')
  assert.equal(calls.order, 1, 'no second fetch once it’s copied')
})

test('when Shopify can’t give the order, the page says it’s still being set up and offers Shopify’s order status page', async () => {
  const { db, calls } = world({ orderFails: true })
  const page = await quietly(() => deployed(() => loadOrderPage(ORDER_ID)))
  assert.deepEqual(page, { kind: 'pending', shopifyStatusUrl: STATUS_PAGE })
  assert.deepEqual(calls, { order: 1, status: 1 })
  assert.equal(db.rows('shopify_orders').length, 0)

  const html = renderToStaticMarkup(await quietly(() => deployed(() => open(ORDER_ID, signed()))))
  assert.match(html, /We’re still setting up your order page/)
  assert.match(html, /Check back in a few minutes\./)
  assert.ok(html.includes(`href="${STATUS_PAGE.replace(/&/g, '&amp;')}"`), 'Shopify’s order status page, to see it now')
  assert.match(html, /See my order now/)
  assert.ok(html.includes(`href="/order-status/${ORDER_ID}/?t=${signed()}"`), 'and Check again, the same signed link')
  assert.doesNotMatch(html, /This order link doesn’t work/)
})

test('with no Shopify order status page either, it still says it’s being set up, with Check again', async () => {
  world({ orderFails: true, statusPage: null })
  const html = renderToStaticMarkup(await quietly(() => deployed(() => open(ORDER_ID, signed()))))
  assert.match(html, /We’re still setting up your order page/)
  assert.doesNotMatch(html, /See my order now|Shopify/)
  assert.match(html, /Check again/)
})

test('a Shopify that doesn’t answer holds the page five seconds at most', async () => {
  const { calls } = world({ orderHangs: true })
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  try {
    const loading = deployed(() => loadOrderPage(ORDER_ID))
    while (calls.order === 0) await new Promise((resolve) => setImmediate(resolve))
    mock.timers.tick(5_000)
    assert.deepEqual(await loading, { kind: 'pending', shopifyStatusUrl: null })
    assert.equal(calls.status, 0, 'no time left to ask for Shopify’s page')
  } finally {
    mock.timers.reset()
  }
})

test('a local run of the site never copies (it reads the production database): still being set up, nothing asked or written', async () => {
  const { db, calls } = world()
  const page = await loadOrderPage(ORDER_ID)
  assert.deepEqual(page, { kind: 'pending', shopifyStatusUrl: null })
  assert.deepEqual(calls, { order: 0, status: 0 })
  assert.equal(db.rows('shopify_orders').length, 0)
  assert.equal(db.rows('rate_limits').length, 0)
})

test('Shopify is asked about one order at most ten times in ten minutes; after that, still being set up, without asking', async () => {
  const { calls } = world({ orderFails: true })
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-14T15:02:00Z') })
  try {
    for (let i = 0; i < 10; i++) assert.equal((await quietly(() => deployed(() => loadOrderPage(ORDER_ID)))).kind, 'pending')
    assert.equal(calls.order, 10)
    const page = await deployed(() => loadOrderPage(ORDER_ID))
    assert.deepEqual(page, { kind: 'pending', shopifyStatusUrl: null })
    assert.equal(calls.order, 10, 'not asked again')
    assert.equal(calls.status, 10)
  } finally {
    mock.timers.reset()
  }
})

test('an order Shopify says doesn’t exist, or one deleted in the copy, gets "this order link doesn’t work"', async () => {
  const { db, calls } = world({ order: () => null })
  assert.deepEqual(await deployed(() => loadOrderPage(ORDER_ID)), { kind: 'missing' })
  assert.equal(calls.order, 1)
  assert.equal(db.rows('shopify_orders').length, 0, 'nothing written')
  assert.match(renderToStaticMarkup(await deployed(() => open(ORDER_ID, signed()))), /This order link doesn’t work/)

  const deleted = world({ copied: [orderNode()] })
  deleted.db.rows('shopify_orders')[0].deleted_at = new Date().toISOString()
  assert.deepEqual(await deployed(() => loadOrderPage(ORDER_ID)), { kind: 'missing' })
  assert.deepEqual(deleted.calls, { order: 0, status: 0 }, 'Shopify isn’t asked about an order deleted there')
})

test('a bad, unsigned or someone else’s link still gets "this order link doesn’t work", with nothing looked up', async () => {
  const other = '7186116673607'
  for (const [id, t] of [
    [ORDER_ID, undefined],
    [ORDER_ID, ''],
    [ORDER_ID, 'not-a-signature'],
    [ORDER_ID, signed().slice(0, -1)],
    [ORDER_ID, signed(other)],
    [ORDER_ID, [signed(), signed()]],
    ['abc', signed()],
  ]) {
    const { db, calls } = world()
    const html = renderToStaticMarkup(await deployed(() => open(id, t)))
    assert.match(html, /This order link doesn’t work/, `${id} ${t}`)
    assert.doesNotMatch(html, /still setting up/)
    assert.deepEqual(calls, { order: 0, status: 0 }, 'Shopify isn’t asked')
    assert.equal(db.rows('rate_limits').length, 0, 'nothing counted or written')
    assert.equal(globalThis.__cs.fetched.length, 0)
  }
})
