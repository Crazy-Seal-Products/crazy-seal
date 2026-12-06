// The Shopify webhook route: only a body signed with the webhook secret is acted on.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { setup, request } from '../helpers.mjs'

process.env.SHOPIFY_WEBHOOK_SECRET = 'whsec-test'
const { POST } = await import('@/app/api/shopify/webhooks/route')

const sign = (body, secret = 'whsec-test') => createHmac('sha256', secret).update(body, 'utf8').digest('base64')
const hook = (topic, body, signature = sign(body)) =>
  POST(request('/api/shopify/webhooks/', { method: 'POST', body, origin: null, headers: { 'x-shopify-topic': topic, 'x-shopify-hmac-sha256': signature, 'content-type': 'application/json' } }))

function world() {
  return setup({
    tables: {
      shopify_orders: [{ shopify_id: 'gid://shopify/Order/9', name: '#9001', deleted_at: null }],
      shopify_customers: [{ shopify_id: 'gid://shopify/Customer/1', email: 'mike@example.com', deleted_at: null }],
      shopify_sync_state: [],
    },
  })
}

test('an unsigned or wrongly signed webhook changes nothing', async () => {
  const db = world()
  const body = JSON.stringify({ id: 9 })
  assert.equal((await hook('orders/delete', body, '')).status, 401)
  assert.equal((await hook('orders/delete', body, sign(body, 'someone-elses-secret'))).status, 401)
  assert.equal((await hook('orders/delete', body, sign(JSON.stringify({ id: 10 })))).status, 401, 'a signature for a different body')
  assert.equal(db.tables.shopify_orders[0].deleted_at, null)
  assert.equal(db.tables.shopify_sync_state.length, 0, 'not counted as a delivery')
})

test('a signed delete marks the row deleted and notes that a webhook arrived', async () => {
  const db = world()
  assert.equal((await hook('orders/delete', JSON.stringify({ id: 9 }))).status, 200)
  assert.ok(db.tables.shopify_orders[0].deleted_at)
  assert.equal((await hook('customers/delete', JSON.stringify({ admin_graphql_api_id: 'gid://shopify/Customer/1' }))).status, 200)
  assert.ok(db.tables.shopify_customers[0].deleted_at)
  assert.equal(db.tables.shopify_sync_state.length, 1)
  assert.equal(db.tables.shopify_sync_state[0].resource, 'webhooks')
  assert.equal(db.tables.shopify_sync_state[0].cursor, 'customers/delete')
})

test('a signed webhook that is not JSON, or for a topic we do not use, is acknowledged and ignored', async () => {
  const db = world()
  const garbage = await hook('orders/updated', 'not json')
  assert.equal(garbage.status, 200)
  assert.equal((await garbage.json()).skipped, true)
  const other = await hook('products/update', JSON.stringify({ id: 1 }))
  assert.equal(other.status, 200)
  assert.equal((await other.json()).ignored, 'products/update')
  assert.equal(db.tables.shopify_orders[0].deleted_at, null)
})

test('when Shopify cannot be reached the webhook answers 500 so Shopify sends it again, and it is not noted as received', async () => {
  const db = world() // the default fetch refuses every call except Turnstile
  const original = console.error
  console.error = () => {}
  try {
    assert.equal((await hook('orders/updated', JSON.stringify({ id: 9 }))).status, 500)
  } finally {
    console.error = original
  }
  // The health check's "last webhook" means one that was applied (review round 1).
  assert.equal(db.tables.shopify_sync_state.length, 0)
})
