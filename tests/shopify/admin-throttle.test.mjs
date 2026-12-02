// Shopify's Admin API answers "THROTTLED" (or HTTP 429) when the store is over its rate limit, and
// in that case has not carried the request out. The client waits and sends it again a few times;
// anything else is thrown as it is, so a request that may have been carried out is never repeated.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, json } from '../helpers.mjs'

process.env.SHOPIFY_STORE_DOMAIN = 'throttle-test.myshopify.com'
process.env.SHOPIFY_CLIENT_ID = 'id'
process.env.SHOPIFY_CLIENT_SECRET = 'secret'

const { shopifyAdminGraphql } = await import('@/lib/shopify/admin')

const THROTTLED = (requestedQueryCost = 600, currentlyAvailable = 100, restoreRate = 1000) =>
  json({ errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED', cost: { requestedQueryCost, throttleStatus: { maximumAvailable: 2000, currentlyAvailable, restoreRate } } } }] })

/** Shopify answering each GraphQL request with the next of `answers` (the last one repeats). */
function shop(answers) {
  const sent = []
  setup({
    fetch: (url, init) => {
      if (url.includes('/admin/oauth/access_token')) return json({ access_token: 'tok', expires_in: 86400 })
      if (!url.includes('throttle-test.myshopify.com')) return
      sent.push(JSON.parse(init.body))
      const next = answers[Math.min(sent.length - 1, answers.length - 1)]
      return typeof next === 'function' ? next() : next
    },
  })
  return sent
}

test('a throttled query is sent again once the bucket has refilled, and its answer returned', async () => {
  const sent = shop([() => THROTTLED(), () => json({ data: { products: { nodes: [{ id: 'p1' }] } } })])
  const started = Date.now()
  const data = await shopifyAdminGraphql('query { products(first: 1) { nodes { id } } }', { a: 1 })
  assert.deepEqual(data, { products: { nodes: [{ id: 'p1' }] } })
  assert.equal(sent.length, 2)
  assert.deepEqual(sent[0], sent[1], 'the same request both times')
  // 500 points short at 1000 points a second: about three quarters of a second, never under half.
  assert.ok(Date.now() - started >= 500, 'it waited before trying again')
  assert.ok(Date.now() - started < 3000)
})

test('a throttled mutation is safe to send again: Shopify did not carry it out', async () => {
  const created = []
  const sent = shop([
    () => THROTTLED(10, 0, 1000),
    () => {
      created.push('gid://shopify/DraftOrder/1')
      return json({ data: { draftOrderCreate: { draftOrder: { id: 'gid://shopify/DraftOrder/1' }, userErrors: [] } } })
    },
  ])
  const data = await shopifyAdminGraphql('mutation { draftOrderCreate(input: {}) { draftOrder { id } userErrors { message } } }')
  assert.equal(data.draftOrderCreate.draftOrder.id, 'gid://shopify/DraftOrder/1')
  assert.equal(sent.length, 2)
  assert.equal(created.length, 1, 'one draft order')
})

test('HTTP 429 is waited out the same way', async () => {
  const sent = shop([() => new Response('', { status: 429, headers: { 'retry-after': '0.5' } }), () => json({ data: { ok: true } })])
  assert.deepEqual(await shopifyAdminGraphql('query { shop { name } }'), { ok: true })
  assert.equal(sent.length, 2)
})

test('it gives up after three more tries, with Shopify\'s own message', async () => {
  const sent = shop([() => THROTTLED(10, 0, 1000)])
  await assert.rejects(() => shopifyAdminGraphql('query { shop { name } }'), /THROTTLED/)
  assert.equal(sent.length, 4, 'the first try and three more')
})

test('any other answer is thrown at once and the request is not repeated', async () => {
  for (const [answer, message] of [
    [() => json({ errors: [{ message: 'Field does not exist', extensions: { code: 'undefinedField' } }] }), /Field does not exist/],
    // A throttle mixed with another error is not "only throttled": do not repeat it.
    [() => json({ errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }, { message: 'Internal error' }] }), /Internal error/],
    [() => new Response('', { status: 500 }), /HTTP 500/],
    [() => new Response('', { status: 502 }), /HTTP 502/],
    [() => new Response('', { status: 401 }), /HTTP 401/],
  ]) {
    const sent = shop([answer])
    await assert.rejects(() => shopifyAdminGraphql('mutation { draftOrderCreate(input: {}) { draftOrder { id } } }'), message)
    assert.equal(sent.length, 1)
  }
})
