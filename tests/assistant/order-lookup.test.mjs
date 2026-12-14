// "Where's my order?" in the website assistant: nothing about an order until the order number and the
// email or phone on it both match; a miss is word for word the same whether the order exists or not;
// the answer carries tracking and the order page, never another customer's details; and lookups are
// limited per chat, per IP, per order number and per contact detail.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup } from '../helpers.mjs'
import { lineItemRowsFor, orderNode, orderRowFor, ORDER_ID } from '../orders/fixtures.mjs'

process.env.NEXT_PUBLIC_SITE_URL = 'https://crazyseal.com'
process.env.PDF_SECRET = 'test-pdf-secret'
delete process.env.VERCEL

const { customerTools, dealerTools } = await import('@/lib/ai/tools')
const { ASSISTANT_NO_MATCH } = await import('@/lib/orders/assistant')
const { verifyOrderPageToken } = await import('@/lib/orders/links')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')

function world() {
  resetLocalRateLimits()
  const node = orderNode()
  const other = { ...orderRowFor(orderNode({ email: 'sam@example.com', phone: '+12025550100' })), shopify_id: 'gid://shopify/Order/2', legacy_resource_id: '2', number: 7174, name: '#7174' }
  return setup({ tables: { shopify_orders: [orderRowFor(node), other], shopify_order_line_items: lineItemRowsFor(node), rate_limits: [] } })
}

const tool = (callers = ['chat:c1', 'ip:203.0.113.9']) => customerTools(callers).find((t) => t.name === 'look_up_order')
const ask = (input, callers) => tool(callers).run(input)

test('the website assistant has the order lookup, and only that', () => {
  assert.deepEqual(customerTools(['chat:x']).map((t) => t.name), ['look_up_order'])
})

test('with the order number and the email on the order: status, each box with its tracking link, and the order page', async () => {
  world()
  const answer = await ask({ order_number: '#7173', email: 'dana.lopez@example.com' })
  assert.match(answer, /^VERIFIED/)
  const data = JSON.parse(answer.slice(answer.indexOf('{')))
  assert.equal(data.order, '#7173')
  assert.equal(data.status, 'Partly delivered')
  assert.equal(data.boxes, 2)
  assert.deepEqual(data.shipments.map((s) => s.tracking[0].number), ['549519423899', '549519423903'])
  assert.ok(data.shipments.every((s) => s.tracking[0].link.startsWith('https://www.fedex.com/')))
  assert.deepEqual(data.shipments.map((s) => s.status), ['Out for delivery', 'Delivered'])
  const page = new URL(data.order_page)
  assert.equal(page.pathname, `/order-status/${ORDER_ID}/`)
  assert.ok(verifyOrderPageToken(ORDER_ID, page.searchParams.get('t')))
  assert.match(data.separate_boxes_notice, /may arrive in more than one box, on different days/)
  // Nothing personal goes back to the model.
  for (const secret of ['dana.lopez@example.com', '8135550199', '805-555-0142', '12 Bay St', '455.17']) assert.ok(!answer.includes(secret), secret)
})

test('an old order with no tracking on file, or tracking gone quiet, is described as such', async () => {
  const db = world()
  const o = db.tables.shopify_orders[0]
  Object.assign(o, { shopify_created_at: '2021-04-01T15:00:00Z', processed_at: '2021-04-01T15:00:00Z', fulfillments: [{ id: 'gid://shopify/Fulfillment/9', status: 'SUCCESS', displayStatus: 'OUT_FOR_DELIVERY', createdAt: '2021-04-03T15:00:00Z', updatedAt: '2021-04-06T15:00:00Z', trackingInfo: [{ company: 'FedEx', number: '777', url: null }] }, { id: 'gid://shopify/Fulfillment/10', status: 'SUCCESS', displayStatus: 'FULFILLED', createdAt: '2021-04-03T15:00:00Z', trackingInfo: [] }] })
  const answer = await ask({ order_number: '7173', email: 'dana.lopez@example.com' })
  const data = JSON.parse(answer.slice(answer.indexOf('{')))
  assert.equal(data.status, 'Shipped')
  assert.equal(data.expected_by, null)
  assert.deepEqual(data.shipments.map((s) => s.status), ['Shipped', 'Shipped'])
  assert.equal(data.shipments.find((s) => s.tracking.length).tracking_note, 'No tracking update since Tue, Apr 6, 2021; where it is now isn\'t known.')
  assert.equal(data.shipments.find((s) => !s.tracking.length).tracking_note, 'No tracking number on file for this box.')
  // Two boxes, but long since shipped: nothing is still to arrive, so no "more than one box" notice.
  assert.equal(data.boxes, 2)
  assert.equal(data.separate_boxes_notice, undefined)
})

test('an old part-shipped order: nothing "still to ship" or more to come, the rest listed as never marked shipped', async () => {
  const db = world()
  const o = db.tables.shopify_orders[0]
  Object.assign(o, {
    shopify_created_at: '2021-04-01T15:00:00Z',
    processed_at: '2021-04-01T15:00:00Z',
    fulfillment_status: 'PARTIALLY_FULFILLED',
    fulfillments: [{ id: 'gid://shopify/Fulfillment/9', status: 'SUCCESS', displayStatus: 'DELIVERED', createdAt: '2021-04-03T15:00:00Z', deliveredAt: '2021-04-06T15:00:00Z', trackingInfo: [{ company: 'FedEx', number: '777', url: null }] }],
  })
  db.tables.shopify_order_line_items[1].unfulfilled_quantity = 1
  const answer = await ask({ order_number: '7173', email: 'dana.lopez@example.com' })
  const data = JSON.parse(answer.slice(answer.indexOf('{')))
  assert.equal(data.status, 'Partly delivered')
  assert.equal(data.more_to_ship, false)
  assert.deepEqual(data.still_to_ship, [])
  assert.deepEqual(data.not_marked_shipped, ['1 × Crazy Cloth (324 FT)'])
  assert.equal(data.separate_boxes_notice, undefined)
})

test('a box gone quiet gives no last scan: where it was years ago isn’t where it is', async () => {
  const db = world()
  const o = db.tables.shopify_orders[0]
  Object.assign(o, {
    shopify_created_at: '2021-04-01T15:00:00Z',
    processed_at: '2021-04-01T15:00:00Z',
    fulfillments: [{ id: 'gid://shopify/Fulfillment/9', status: 'SUCCESS', displayStatus: 'OUT_FOR_DELIVERY', createdAt: '2021-04-03T15:00:00Z', trackingInfo: [{ company: 'FedEx', number: '777', url: null }], events: { nodes: [{ id: 'e1', status: 'OUT_FOR_DELIVERY', happenedAt: '2021-04-06T15:00:00Z', message: 'On FedEx vehicle for delivery', city: 'SIMI VALLEY', province: 'CA', country: 'United States' }] } }],
  })
  const answer = await ask({ order_number: '7173', email: 'dana.lopez@example.com' })
  const [box] = JSON.parse(answer.slice(answer.indexOf('{'))).shipments
  assert.equal(box.status, 'Shipped')
  assert.equal(box.latest_scan, null)
  assert.match(box.tracking_note, /^No tracking update since Tue, Apr 6, 2021/)
})

test('the phone number on the order works as well as the email', async () => {
  world()
  assert.match(await ask({ order_number: '7173', phone: '(805) 555-0142' }), /^VERIFIED/)
})

test('a wrong email, someone else’s order, and an order that does not exist all get the same answer', async () => {
  world()
  const answers = [
    await ask({ order_number: '7173', email: 'someone@example.com' }),
    await ask({ order_number: '7174', email: 'dana.lopez@example.com' }),
    await ask({ order_number: '9999', email: 'dana.lopez@example.com' }),
    await ask({ order_number: '7173', phone: '202-555-0100' }),
  ]
  assert.ok(answers.every((a) => a === ASSISTANT_NO_MATCH), answers.join('\n'))
  assert.ok(!ASSISTANT_NO_MATCH.includes('7173') && !ASSISTANT_NO_MATCH.includes('#'))
})

test('without an email or phone it asks for one, and looks nothing up', async () => {
  const db = world()
  const before = db.log.length
  const answer = await ask({ order_number: '7173' })
  assert.match(answer, /ask the customer for the email address or phone number/i)
  assert.ok(!db.log.slice(before).some((l) => l.table === 'shopify_orders'), 'no order read')
  assert.match(await ask({ email: 'dana.lopez@example.com' }), /order number/i)
})

test('lookups are limited per chat, and a new chat from the same IP is limited too', async () => {
  world()
  const answers = []
  for (let i = 0; i < 9; i++) answers.push(await ask({ order_number: String(8000 + i), email: `guess${i}@example.com` }, ['chat:c1', 'ip:203.0.113.9']))
  assert.ok(answers.slice(0, 8).every((a) => a === ASSISTANT_NO_MATCH))
  assert.match(answers[8], /^TOO MANY LOOKUPS/)
  assert.match(await ask({ order_number: '7173', email: 'dana.lopez@example.com' }, ['chat:c2', 'ip:203.0.113.9']), /^TOO MANY LOOKUPS/, 'the IP is over its limit too')
  assert.match(await ask({ order_number: '7173', email: 'dana.lopez@example.com' }, ['chat:c3', 'ip:198.51.100.1']), /^VERIFIED/, 'someone else is not affected')
})

test('the dealer assistant tracks only the dealer’s own orders', async () => {
  const db = world()
  db.tables.shopify_customers = [
    { shopify_id: 'gid://shopify/Customer/1', email: 'dana.lopez@example.com', verified_email: true, display_name: 'Dana Lopez', tags: [], number_of_orders: 1, deleted_at: null },
    { shopify_id: 'gid://shopify/Customer/2', email: 'sam@example.com', verified_email: true, display_name: 'Sam', tags: [], number_of_orders: 1, deleted_at: null },
  ]
  db.tables.shopify_orders[1].customer_shopify_id = 'gid://shopify/Customer/2'
  db.tables.pro_users = [{ id: 'u1', email: 'dana.lopez@example.com', shopify_customer_id: 'gid://shopify/Customer/1', display_name: 'Dana Lopez' }]
  const user = { id: 'u1', email: 'dana.lopez@example.com', business_name: 'Lopez Roofing', display_name: 'Dana Lopez', phone: null, shopify_customer_id: 'gid://shopify/Customer/1', status_override: null }
  const track = dealerTools(user, () => null).find((t) => t.name === 'track_my_order')
  const mine = JSON.parse(await track.run({ order_number: '#7173' }))
  assert.equal(mine.order, '#7173')
  assert.deepEqual(mine.shipments.map((s) => s.tracking[0].number), ['549519423899', '549519423903'])
  assert.match(await track.run({ order_number: '7174' }), /^No order #7174 on this account/, 'another customer’s order is not found')
})

test('the chat screen: a "never arrived" chat answered with tracking files no ticket; a failed lookup, a second message with no lookup, damage and missing items do', async () => {
  for (const key of ['OPENAI_API_KEY', 'AI_GATEWAY_API_KEY', 'VERCEL_OIDC_TOKEN', 'VERCEL', 'ANTHROPIC_API_KEY']) delete process.env[key]
  process.env.AI_SCREEN_MODEL = 'gpt-6-luna'
  const { screenCustomerConversation } = await import('@/lib/ai/screen')
  let n = 0
  const chat = (messages) => {
    const id = `aaaaaaaa-aaaa-4aaa-8aaa-${String(++n).padStart(12, '0')}`
    return { conversation: { id, assistant: 'customer', sampled: false }, messages: messages.map((m, i) => ({ id: `${id}-${i}`, conversation_id: id, created_at: new Date(Date.now() + i * 1000).toISOString(), error: null, tool_calls: null, ...m })) }
  }
  const lookup = [{ name: 'look_up_order', input: {}, ok: true }]
  const foundAnswer = { role: 'assistant', content: 'Box 2 is out for delivery today: [your order page](https://crazyseal.com/order-status/1/?t=x)', tool_calls: lookup }
  const askAnswer = { role: 'assistant', content: 'I can check. What’s your order number and the email you used?' }
  const cases = {
    'answered with tracking': [chat([{ role: 'user', content: 'Part of my order #7173 never arrived' }, foundAnswer]), false],
    'first message, not looked up yet': [chat([{ role: 'user', content: 'Part of my order never arrived' }, askAnswer]), false],
    'asked, then answered with tracking': [chat([{ role: 'user', content: 'Part of my order never arrived' }, askAnswer, { role: 'user', content: '#7173, dana@example.com' }, foundAnswer]), false],
    'a plain "hasn’t arrived yet"': [chat([{ role: 'user', content: 'My order hasn’t arrived yet' }, askAnswer]), false],
    'the lookup found nothing': [chat([{ role: 'user', content: 'My order never arrived, #7173 dana@example.com' }, { role: 'assistant', content: 'I couldn’t find an order with that number and email.', tool_calls: lookup }]), true],
    'a second message and still no lookup': [chat([{ role: 'user', content: 'Part of my order never arrived' }, askAnswer, { role: 'user', content: 'I don’t have the number' }, askAnswer]), true],
    'a damaged box, after tracking': [chat([{ role: 'user', content: 'One box arrived damaged' }, foundAnswer]), true],
    'something missing from a box, after tracking': [chat([{ role: 'user', content: 'The box was missing a can, order #7173' }, foundAnswer]), true],
    'still never arrived after tracking': [chat([{ role: 'user', content: 'Where is order #7173?' }, foundAnswer, { role: 'user', content: 'Tracking says delivered but it never arrived' }, foundAnswer]), true],
  }
  const chats = Object.values(cases).map(([c]) => c)
  const db = setup({ tables: { ai_conversations: chats.map((c) => c.conversation), ai_messages: chats.flatMap((c) => c.messages), support_tickets: [], support_messages: [], staff: [] } })
  const original = console.error
  console.error = () => {}
  try {
    for (const c of chats) await screenCustomerConversation(c.conversation.id)
  } finally {
    console.error = original
  }
  const flagged = new Set(db.tables.support_tickets.filter((t) => t.kind === 'auto_flag').map((t) => t.conversation_id))
  for (const [name, [c, expected]] of Object.entries(cases)) assert.equal(flagged.has(c.conversation.id), expected, name)
})
