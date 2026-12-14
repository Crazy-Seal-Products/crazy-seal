// Refunds and cancelling Shopify orders through Curtis Live (src/lib/agent/live/order-tools.ts):
// Admins and Developers only, worked out from Shopify at the moment, a card with the exact amount,
// only its button does it (never a spoken or typed yes), and nothing when the amount changed since.
// Shopify is faked at fetch: nothing here reaches the real store.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, json } from '../helpers.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'publishable'
process.env.SHOPIFY_STORE_DOMAIN = 'test-store.myshopify.com'
process.env.SHOPIFY_CLIENT_ID = 'id'
process.env.SHOPIFY_CLIENT_SECRET = 'secret'

const { ORDER_TOOLS, movesMoney, forgetShopifyScopes } = await import('@/lib/agent/live/order-tools')
const { LIVE_TOOLS } = await import('@/lib/agent/live/tools')
const { adminCapabilities } = await import('@/lib/agent/live/admin-tools')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')

const refund = ORDER_TOOLS.find((t) => t.name === 'refund_order')
const cancel = ORDER_TOOLS.find((t) => t.name === 'cancel_order')
const ADMIN = { kind: 'staff', email: 'jordan@crazyseal.com', name: 'Jordan', role: 'admin', sections: ['orders', 'help'] }
const ctx = { agent: 'curtis-live', conversationId: null }
const GID = 'gid://shopify/Order/555'

const line = (n, title, quantity, refundableQuantity = quantity) => ({ id: `gid://shopify/LineItem/${n}`, title, variantTitle: null, quantity, refundableQuantity })
const money = (amount) => ({ shopMoney: { amount: String(amount), currencyCode: 'USD' } })

/** A fake Shopify: the order as it is now, its suggested refunds, and what each mutation was sent. */
function shop({ scopes = ['read_orders', 'write_orders'], order = {}, refunded = 0, fail = null } = {}) {
  const sent = { refunds: [], cancels: [], queries: [] }
  const state = {
    id: GID, name: '#7200', legacyResourceId: '555', test: false, cancelledAt: null, displayFinancialStatus: 'PAID', displayFulfillmentStatus: 'UNFULFILLED',
    customer: { displayName: 'Dana Lopez' },
    totalReceivedSet: money(330), totalRefundedSet: money(refunded),
    lineItems: { nodes: [line(1, 'Crazy Seal RV kit', 1), line(2, 'Crazy Patch', 2)] },
    ...order,
  }
  const left = () => 330 - Number(state.totalRefundedSet.shopMoney.amount)
  const suggest = ({ lines = [], shipping = false, full = false }) => {
    const price = { 'gid://shopify/LineItem/1': 280, 'gid://shopify/LineItem/2': 15 }
    const items = full ? state.lineItems.nodes.filter((l) => l.refundableQuantity > 0).map((l) => ({ lineItem: { id: l.id, title: l.title }, quantity: l.refundableQuantity })) : lines.map((l) => ({ lineItem: { id: l.lineItemId, title: 'x' }, quantity: l.quantity }))
    const ship = full || shipping ? 20 : 0
    const amount = full ? left() : items.reduce((n, l) => n + price[l.lineItem.id] * l.quantity, 0) + ship
    return {
      amountSet: money(amount), maximumRefundableSet: money(left()), shipping: { amountSet: money(ship) },
      refundLineItems: items,
      suggestedTransactions: amount > 0 || full ? [{ gateway: 'shopify_payments', formattedGateway: 'Shopify Payments', kind: 'SUGGESTED_REFUND', amountSet: money(full ? left() : amount), maximumRefundableSet: money(left()), parentTransaction: { id: 'gid://shopify/OrderTransaction/9' } }] : [],
    }
  }
  const fetch = async (url, init) => {
    if (url.includes('/admin/oauth/access_token')) return json({ access_token: 'tok', expires_in: 86400 })
    if (!url.includes('/graphql.json')) return
    const { query, variables } = JSON.parse(init.body)
    sent.queries.push(query.trim().split(/[\s({]/)[1] || 'scopes')
    if (/currentAppInstallation/.test(query)) return json({ data: { currentAppInstallation: { accessScopes: scopes.map((handle) => ({ handle })) } } })
    if (/query Order/.test(query)) return json({ data: { order: variables.id === GID ? state : null } })
    if (/query Suggest/.test(query)) return json({ data: { order: { suggestedRefund: suggest(variables) } } })
    if (/mutation Refund/.test(query)) {
      sent.refunds.push(variables.input)
      if (fail) return json({ data: { refundCreate: { refund: null, userErrors: [{ field: null, message: fail }] } } })
      const total = variables.input.transactions.reduce((n, t) => n + Number(t.amount), 0)
      return json({ data: { refundCreate: { refund: { id: 'gid://shopify/Refund/1', totalRefundedSet: money(total) }, userErrors: [] } } })
    }
    if (/mutation Cancel/.test(query)) {
      sent.cancels.push(variables)
      return json({ data: { orderCancel: { job: { id: 'gid://shopify/Job/1', done: false }, orderCancelUserErrors: [] } } })
    }
  }
  clearAdminCache()
  forgetShopifyScopes()
  setup({ tables: { shopify_orders: [{ id: '1', shopify_id: GID, name: '#7200', legacy_resource_id: '555', deleted_at: null }] }, fetch })
  return { sent, state }
}

const parsed = (tool, raw) => {
  const input = tool.parse(raw)
  assert.notEqual(typeof input, 'string', String(input))
  return input
}

test('only Admins and Developers with Orders get them; a Sales rep or Staff never move money through Curtis', () => {
  for (const t of ORDER_TOOLS) assert.ok(LIVE_TOOLS.includes(t))
  assert.equal(movesMoney(ADMIN), true)
  assert.equal(movesMoney({ ...ADMIN, role: 'developer' }), true)
  assert.equal(movesMoney({ ...ADMIN, role: 'sales_rep' }), false)
  assert.equal(movesMoney({ ...ADMIN, role: 'staff' }), false)
  assert.equal(movesMoney({ ...ADMIN, sections: ['help'] }), false)
  // Cards only, each needing a clear ask; never a direct write.
  for (const t of ORDER_TOOLS) assert.deepEqual([t.risk, t.direct, t.minPolicy], ['destructive', undefined, 0.85])
  assert.match(adminCapabilities(ADMIN).join(' '), /refund or cancel Shopify orders, each only with the button/)
  assert.doesNotMatch(adminCapabilities({ ...ADMIN, role: 'sales_rep' }).join(' '), /refund/)
})

test('without the store’s write_orders permission he says so, and no card is offered', async () => {
  const { sent } = shop({ scopes: ['read_orders', 'read_all_orders'] })
  const card = await refund.propose(ADMIN, parsed(refund, { order: '7200', mode: 'full', reason: 'Wrong color' }), ctx)
  assert.match(card, /doesn’t have permission to change orders \(write_orders\)/)
  assert.match(await cancel.propose(ADMIN, parsed(cancel, { order: '7200', reason: 'customer', note: 'Changed mind' }), ctx), /write_orders/)
  assert.deepEqual([sent.refunds.length, sent.cancels.length], [0, 0])
})

test('a full refund: the card has Shopify’s exact amount, and pressing it refunds exactly that to the original payment', async () => {
  const { sent } = shop()
  assert.match(String(refund.parse({ order: '7200', mode: 'full' })), /Ask why/)
  const card = await refund.propose(ADMIN, parsed(refund, { order: '#7200', mode: 'full', reason: 'Wrong color shipped' }), ctx)
  assert.equal(card.title, 'Refund $330.00 on order #7200?')
  assert.equal(card.confirmLabel, 'Refund $330.00')
  assert.equal(card.input.expect_cents, 33000)
  assert.deepEqual(card.fields.map((f) => [f.name, f.value]), [['notify', 'no']])
  assert.match(card.lines.find((l) => l.label === 'Amount').value, /back to Shopify Payments/)
  assert.match(card.lines.find((l) => l.label === 'Refund').value, /1 × Crazy Seal RV kit\n2 × Crazy Patch\nShipping \$20\.00/)
  assert.equal(sent.refunds.length, 0, 'nothing is refunded by showing the card')

  const done = await refund.execute(ADMIN, card.input, ctx)
  assert.equal(done.ok, true)
  assert.match(done.message, /Refunded \$330\.00 on #7200/)
  assert.equal(done.link.href, '/portal/admin/orders/555/')
  const [input] = sent.refunds
  assert.equal(input.orderId, GID)
  assert.equal(input.note, 'Wrong color shipped')
  assert.equal(input.notify, false, 'the customer isn’t emailed unless the card says so')
  assert.deepEqual(input.transactions, [{ orderId: GID, parentId: 'gid://shopify/OrderTransaction/9', gateway: 'shopify_payments', kind: 'REFUND', amount: '330.00' }])
  assert.ok(input.refundLineItems.every((l) => l.restockType === 'NO_RESTOCK'), 'inventory is never changed')
  assert.deepEqual(input.shipping, { shippingRefundAmount: { amount: '20.00', currencyCode: 'USD' } })
})

test('if the order changed since the card (someone refunded part of it), pressing it refunds nothing', async () => {
  const { sent, state } = shop()
  const card = await refund.propose(ADMIN, parsed(refund, { order: '7200', mode: 'full', reason: 'Damaged' }), ctx)
  state.totalRefundedSet = money(100)
  const done = await refund.execute(ADMIN, card.input, ctx)
  assert.equal(done.ok, false)
  assert.match(done.error, /Nothing was refunded: the amount is now \$230\.00, not \$330\.00/)
  assert.equal(sent.refunds.length, 0)
})

test('some items, by their number or name; never more than is still refundable', async () => {
  const { sent } = shop()
  assert.match(await refund.propose(ADMIN, parsed(refund, { order: '7200', mode: 'items', items: [{ item: 'patch', quantity: 3 }], reason: 'Extra' }), ctx), /Only 2 of Crazy Patch can still be refunded/)
  assert.match(await refund.propose(ADMIN, parsed(refund, { order: '7200', mode: 'items', items: [{ item: 'gutter', quantity: 1 }], reason: 'Extra' }), ctx), /No item on #7200 matches “gutter”. The items: 1\. Crazy Seal RV kit/)
  const card = await refund.propose(ADMIN, parsed(refund, { order: '7200', mode: 'items', items: [{ item: '2', quantity: 1 }], reason: 'One patch too many' }), ctx)
  assert.equal(card.title, 'Refund $15.00 on order #7200?')
  // Switching the card to email them is the only change it takes.
  const edited = parsed(refund, { ...card.input, notify: 'yes' })
  assert.equal((await refund.execute(ADMIN, edited, ctx)).ok, true)
  assert.deepEqual(sent.refunds[0].refundLineItems, [{ lineItemId: 'gid://shopify/LineItem/2', quantity: 1, restockType: 'NO_RESTOCK' }])
  assert.equal(sent.refunds[0].notify, true)
  assert.equal(sent.refunds[0].shipping, undefined)
})

test('a dollar amount only: within what’s left, back to the payment, with no items', async () => {
  const { sent } = shop({ refunded: 300 })
  assert.match(await refund.propose(ADMIN, parsed(refund, { order: '7200', mode: 'amount', amount: 50, reason: 'Goodwill' }), ctx), /Only \$30\.00 can still be refunded/)
  const card = await refund.propose(ADMIN, parsed(refund, { order: '7200', mode: 'amount', amount: 25.5, reason: 'Goodwill' }), ctx)
  assert.equal(card.input.expect_cents, 2550)
  assert.match(card.lines.find((l) => l.label === 'So far').value, /\$330\.00 paid, \$300\.00 refunded before this/)
  assert.equal((await refund.execute(ADMIN, card.input, ctx)).ok, true)
  assert.equal(sent.refunds[0].refundLineItems, undefined)
  assert.deepEqual(sent.refunds[0].transactions.map((t) => t.amount), ['25.50'])
})

test('Shopify refusing a refund is said plainly; a test order isn’t refunded here', async () => {
  shop({ fail: 'Refund amount exceeds the refundable amount' })
  const card = await refund.propose(ADMIN, parsed(refund, { order: '7200', mode: 'full', reason: 'Damaged' }), ctx)
  const done = await refund.execute(ADMIN, card.input, ctx)
  assert.deepEqual(done, { ok: false, error: 'Shopify didn’t refund it: Refund amount exceeds the refundable amount. Nothing was refunded.' })
  shop({ order: { test: true } })
  assert.match(await refund.propose(ADMIN, parsed(refund, { order: '7200', mode: 'full', reason: 'x' }), ctx), /test order/)
  shop()
  assert.match(await refund.propose(ADMIN, parsed(refund, { order: '9999', mode: 'full', reason: 'x' }), ctx), /No order #9999/)
})

test('cancelling: only before it ships; the card says what happens and can change it; Shopify is told exactly that', async () => {
  shop({ order: { displayFulfillmentStatus: 'FULFILLED' } })
  assert.match(await cancel.propose(ADMIN, parsed(cancel, { order: '7200', reason: 'customer', note: 'Changed mind' }), ctx), /already shipped .* Refund what’s needed instead/)
  shop({ order: { cancelledAt: '2026-12-01T00:00:00Z' } })
  assert.match(await cancel.propose(ADMIN, parsed(cancel, { order: '7200', reason: 'customer', note: 'Changed mind' }), ctx), /already cancelled/)

  const { sent } = shop()
  assert.match(String(cancel.parse({ order: '7200', reason: 'bored', note: 'x' })), /reason is one of/)
  const card = await cancel.propose(ADMIN, parsed(cancel, { order: '7200', reason: 'customer', note: 'Ordered the wrong size' }), ctx)
  assert.equal(card.title, 'Cancel order #7200?')
  assert.deepEqual(card.fields.map((f) => [f.name, f.value]), [['refund', 'yes'], ['restock', 'yes'], ['notify', 'no']])
  assert.equal(sent.cancels.length, 0)
  const choices = parsed(cancel, { ...card.input, restock: 'no', notify: 'yes' })
  const done = await cancel.execute(ADMIN, choices, ctx)
  assert.equal(done.ok, true)
  assert.deepEqual(sent.cancels[0], { orderId: GID, refundMethod: { originalPaymentMethodsRefund: true }, restock: false, reason: 'CUSTOMER', notifyCustomer: true, staffNote: 'Ordered the wrong size' })
})

test('a spoken or typed yes can’t press a refund or cancel card: only its button does', async () => {
  const confirms = LIVE_TOOLS.filter((t) => t.confirmsCard)
  assert.deepEqual(confirms.map((t) => t.name).sort(), ['confirm_send', 'confirm_ticket'])
  const ID = '99999999-9999-4999-8999-999999999999'
  clearAdminCache()
  setup({
    tables: {
      agent_actions: [{ id: ID, agent: 'curtis-live', conversation_id: 'conv-1', actor_email: ADMIN.email, tool: 'refund_order', status: 'proposed', risk: 'destructive', input: {}, summary: { title: 'Refund $330.00 on order #7200?', confirmLabel: 'Refund $330.00', lines: [] }, expires_at: new Date(Date.now() + 60_000).toISOString(), created_at: new Date().toISOString() }],
    },
  })
  for (const t of confirms) {
    const answer = await t.propose({ ...ADMIN, sections: ['orders', 'help', 'quotes'] }, {}, { agent: 'curtis-live', conversationId: 'conv-1', page: { path: '/portal/admin/live/', label: 'Curtis Live' }, live: { proposedThisTurn: new Set(), work: [] } })
    assert.equal(typeof answer, 'string', `${t.name} doesn’t take a refund card`)
    assert.match(answer, /different action|can’t verify|press/)
  }
})
