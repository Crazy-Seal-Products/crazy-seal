// Shipments from the stored Shopify fulfillments: boxes, tracking links, where each box is, and the
// order's overall state, as the admin, the portal, the order page, the email and the assistant show it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { box, BOX_1, BOX_2, orderNode } from './fixtures.mjs'

const { boxCount, boxesOf, deliverySummary, liveShipments, shipmentsFromFulfillments, stepOf, lastExpectedDelivery, separateBoxesNoticeApplies, STALE_AFTER_DAYS } = await import('@/lib/orders/shipments')
const { trackingLink, carrierName } = await import('@/lib/orders/carriers')

test('an order with two boxes: both tracking numbers, each linked to FedEx, oldest box first', () => {
  const shipments = shipmentsFromFulfillments(orderNode().fulfillments)
  assert.equal(shipments.length, 2)
  assert.deepEqual(shipments.map((s) => s.id), [BOX_1, BOX_2])
  assert.deepEqual(shipments.map((s) => s.packages[0].number), ['549519423899', '549519423903'])
  assert.ok(shipments.every((s) => s.packages[0].url.startsWith('https://www.fedex.com/fedextrack/?trknbr=')))
  assert.deepEqual(shipments.map((s) => s.label), ['Out for delivery', 'Delivered'])
  assert.deepEqual(shipments.map((s) => s.carrier), ['FedEx', 'FedEx'])
  assert.deepEqual(shipments[0].items, [{ title: 'Crazy Seal', variant: '1 Gallon / White', quantity: 5 }])
  assert.equal(shipments[0].events[0].location, 'Sun Valley, CA', 'FedEx capitals are tidied')
  assert.equal(shipments[1].estimatedDeliveryAt, null, 'a delivered box has no estimate')
  const summary = deliverySummary({ fulfillmentStatus: 'FULFILLED', cancelled: false }, shipments)
  assert.equal(summary.state, 'partly_delivered')
  assert.equal(summary.boxes, 2)
  assert.equal(summary.delivered, 1)
  assert.ok(summary.multipleBoxes)
})

test('two fulfillments with the same tracking number are one box, everywhere it is counted', () => {
  // As order #7177 in the real copy: one box Shopify split into two fulfillments, both delivered.
  const shipments = shipmentsFromFulfillments([
    box(BOX_1, { number: '549519424233', displayStatus: 'DELIVERED', deliveredAt: '2026-12-08T18:15:21Z', items: [[3, 'Crazy Seal', '1 Gallon / White']] }),
    box(BOX_2, { number: '549519424233', displayStatus: 'DELIVERED', deliveredAt: '2026-12-08T18:15:21Z', items: [[2, 'Crazy Seal', '1 Gallon / White'], [1, 'Crazy Cloth', '324 FT']] }),
  ])
  assert.equal(shipments.length, 2, 'staff can still see both of Shopify’s fulfillments')
  const boxes = boxesOf(shipments)
  assert.equal(boxes.length, 1)
  assert.deepEqual(boxes[0].fulfillmentIds.sort(), [BOX_1, BOX_2].sort())
  assert.deepEqual(boxes[0].packages.map((p) => p.number), ['549519424233'])
  assert.deepEqual(boxes[0].items, [{ title: 'Crazy Seal', variant: '1 Gallon / White', quantity: 5 }, { title: 'Crazy Cloth', variant: '324 FT', quantity: 1 }])
  assert.equal(boxCount(shipments), 1)
  const summary = deliverySummary({ fulfillmentStatus: 'FULFILLED', cancelled: false }, shipments)
  assert.deepEqual([summary.boxes, summary.delivered, summary.state, summary.multipleBoxes], [1, 1, 'delivered', false])
  assert.equal(summary.detail, 'Your order has been delivered.')
})

test('a split box that is still moving: one box, the furthest-along status, and a box joined through a second number', () => {
  const shipments = shipmentsFromFulfillments([
    box(BOX_1, { number: '111', displayStatus: 'IN_TRANSIT' }),
    box(BOX_2, { number: '111', displayStatus: 'OUT_FOR_DELIVERY' }),
    box('gid://shopify/Fulfillment/3', { number: '222' }),
  ])
  const boxes = boxesOf(shipments)
  assert.equal(boxes.length, 2)
  assert.equal(boxes[0].label, 'Out for delivery')
  const summary = deliverySummary({ fulfillmentStatus: 'FULFILLED', cancelled: false }, shipments)
  assert.deepEqual([summary.boxes, summary.delivered], [2, 0])
})

test('a shipment Shopify gave two tracking numbers is one box with both, counted once', () => {
  const two = { ...box(BOX_1, { number: '111' }), trackingInfo: [{ company: 'FedEx', number: '111', url: null }, { company: 'FedEx', number: '222', url: null }] }
  const shipments = shipmentsFromFulfillments([two])
  assert.deepEqual(boxesOf(shipments).map((b) => b.packages.map((p) => p.number)), [['111', '222']])
  assert.equal(boxCount(shipments), 1)
  assert.equal(deliverySummary({ fulfillmentStatus: 'FULFILLED', cancelled: false }, shipments).boxes, 1, 'the count matches the one card listed')
})

test('an order whose boxes only have labels so far says so, not "shipped"', () => {
  const shipments = shipmentsFromFulfillments([box(BOX_1, { number: '1', displayStatus: 'LABEL_PRINTED' }), box(BOX_2, { number: '2', displayStatus: 'LABEL_PURCHASED' })])
  const summary = deliverySummary({ fulfillmentStatus: 'FULFILLED', cancelled: false }, shipments)
  assert.equal(summary.state, 'label_created')
  assert.equal(summary.label, 'Label created')
  assert.match(summary.detail, /once FedEx picks them up/)
  const freight = shipmentsFromFulfillments([box(BOX_1, { number: '1', displayStatus: 'LABEL_PRINTED', company: 'Estes' })])
  assert.match(deliverySummary({ fulfillmentStatus: 'PARTIALLY_FULFILLED', cancelled: false }, freight).detail, /^Part of your order is packed and labeled\. Its tracking starts moving once Estes picks it up\. The rest ships separately\.$/)
  const [confirmed] = shipmentsFromFulfillments([box(BOX_1, { number: '1', displayStatus: 'CONFIRMED' })])
  assert.equal(confirmed.label, 'Shipped', 'a carrier-confirmed box never reads as going back to a label')
  const mixed = shipmentsFromFulfillments([box(BOX_1, { number: '1', displayStatus: 'LABEL_PRINTED' }), box(BOX_2, { number: '2', displayStatus: 'IN_TRANSIT' })])
  assert.equal(deliverySummary({ fulfillmentStatus: 'FULFILLED', cancelled: false }, mixed).state, 'on_its_way')
})

test('old orders (the copy goes back to 2019): a box gone quiet reads as shipped, not as Shopify’s last word from years ago', () => {
  const old = (id, extra) => box(id, { createdAt: '2021-03-02T15:00:00Z', estimatedDeliveryAt: '2021-03-05T20:00:00Z', ...extra })
  // A 2021 box Shopify still calls "Out for delivery".
  const stuck = shipmentsFromFulfillments([old(BOX_1, { number: '111', displayStatus: 'OUT_FOR_DELIVERY' })])
  const [b] = boxesOf(stuck)
  assert.deepEqual([b.stage, b.label, b.estimatedDeliveryAt], ['shipped', 'Shipped', null])
  assert.deepEqual(b.stale, { lastUpdateAt: '2021-03-02T15:00:00Z', was: 'Out for delivery' })
  assert.deepEqual(boxesOf(boxesOf(stuck))[0].stale, b.stale, 'reading the boxes again keeps what Shopify last said')
  const summary = deliverySummary({ fulfillmentStatus: 'FULFILLED', cancelled: false, placedAt: '2021-03-01T00:00:00Z' }, stuck)
  assert.deepEqual([summary.state, summary.label], ['shipped', 'Shipped'])
  assert.match(summary.detail, /hasn’t updated in a long time\. If something never arrived, call us\./)
  assert.equal(lastExpectedDelivery(stuck), null, 'no 2021 "expected" date')
  // One delivered, one stuck at "Not delivered".
  const mixed = shipmentsFromFulfillments([old(BOX_1, { number: '1', displayStatus: 'DELIVERED', deliveredAt: '2021-03-05T18:00:00Z' }), old(BOX_2, { number: '2', displayStatus: 'NOT_DELIVERED' })])
  const m = deliverySummary({ fulfillmentStatus: 'FULFILLED', cancelled: false }, mixed)
  assert.deepEqual([m.state, m.label, m.boxes, m.delivered], ['shipped', 'Partly delivered', 2, 1])
  // The same box shipped two days ago is still on its way, and a recent scan keeps an older box live.
  const recent = shipmentsFromFulfillments([box(BOX_1, { number: '1', createdAt: new Date(Date.now() - 2 * 86_400_000).toISOString(), displayStatus: 'IN_TRANSIT' })])
  assert.equal(boxesOf(recent)[0].stale, undefined)
  const slow = shipmentsFromFulfillments([box(BOX_1, { number: '1', createdAt: new Date(Date.now() - (STALE_AFTER_DAYS + 5) * 86_400_000).toISOString(), displayStatus: 'IN_TRANSIT', events: [['IN_TRANSIT', new Date(Date.now() - 86_400_000).toISOString(), 'In transit', 'X', 'TX']] })])
  assert.equal(boxesOf(slow)[0].label, 'In transit')
})

test('old orders with nothing on file: "shipped" when Shopify says so, "no shipping details" when it never did', () => {
  const shipped = deliverySummary({ fulfillmentStatus: 'FULFILLED', cancelled: false, placedAt: '2021-06-01T00:00:00Z' }, [])
  assert.deepEqual([shipped.state, shipped.label], ['shipped', 'Shipped'])
  assert.match(shipped.detail, /tracking numbers aren’t on file here/)
  const noNumber = deliverySummary({ fulfillmentStatus: 'FULFILLED', cancelled: false }, shipmentsFromFulfillments([box(BOX_1, { createdAt: '2019-09-09T15:00:00Z', displayStatus: 'FULFILLED' })]))
  assert.deepEqual([noNumber.state, noNumber.detail], ['shipped', 'This order shipped a while ago. Its tracking numbers aren’t on file here. If something never arrived, call us.'])
  const never = deliverySummary({ fulfillmentStatus: 'UNFULFILLED', cancelled: false, placedAt: '2021-06-01T00:00:00Z' }, [])
  assert.deepEqual([never.state, never.label], ['no_details', 'Ordered'])
  const fresh = deliverySummary({ fulfillmentStatus: 'UNFULFILLED', cancelled: false, placedAt: new Date(Date.now() - 3 * 86_400_000).toISOString() }, [])
  assert.equal(fresh.state, 'preparing', 'a new order is still getting ready to ship')
  // Shopify says part of it shipped, with nothing on file: "partly", not the whole order.
  const part = deliverySummary({ fulfillmentStatus: 'PARTIALLY_FULFILLED', cancelled: false, placedAt: '2021-06-01T00:00:00Z' }, [])
  assert.deepEqual([part.state, part.label, part.detail], ['shipped', 'Partly shipped', 'Part of this order shipped, but its tracking numbers aren’t on file here. Call us if you need help with it.'])
})

test('an old part-shipped order whose box went quiet says some items aren’t marked shipped, as "Still to ship" shows', () => {
  const quiet = shipmentsFromFulfillments([box(BOX_1, { number: '1', createdAt: '2021-03-02T15:00:00Z', displayStatus: 'IN_TRANSIT' })])
  const s = deliverySummary({ fulfillmentStatus: 'PARTIALLY_FULFILLED', cancelled: false, unshipped: 2 }, quiet)
  assert.deepEqual([s.state, s.label, s.moreToShip], ['shipped', 'Partly shipped', true])
  assert.equal(s.detail, 'Part of this order shipped a while ago, and its tracking hasn’t updated in a long time. Some items aren’t marked shipped. If something never arrived, call us.')
})

test('the "more than one box" notice: on orders still arriving, not on delivered or cancelled ones or old ones long since shipped', () => {
  for (const state of ['preparing', 'label_created', 'partly_shipped', 'on_its_way', 'partly_delivered']) assert.equal(separateBoxesNoticeApplies(state), true, state)
  for (const state of ['delivered', 'cancelled', 'shipped', 'no_details']) assert.equal(separateBoxesNoticeApplies(state), false, state)
})

test('an old box that only ever had a label made stays "Label created", and the order says the carrier never scanned it', () => {
  const label = shipmentsFromFulfillments([box(BOX_1, { number: '1', createdAt: '2021-03-02T15:00:00Z', displayStatus: 'LABEL_PRINTED' })])
  const [b] = boxesOf(label)
  assert.deepEqual([b.stage, b.label, b.stale?.was], ['preparing', 'Label created', 'Label created'])
  const s = deliverySummary({ fulfillmentStatus: 'FULFILLED', cancelled: false, placedAt: '2021-03-01T00:00:00Z' }, label)
  assert.deepEqual([s.state, s.label], ['shipped', 'Label created'])
  assert.match(s.detail, /never scanned it/)
  // A label made yesterday is still waiting for pickup.
  const fresh = shipmentsFromFulfillments([box(BOX_1, { number: '1', createdAt: new Date(Date.now() - 86_400_000).toISOString(), displayStatus: 'LABEL_PRINTED' })])
  assert.equal(deliverySummary({ fulfillmentStatus: 'FULFILLED', cancelled: false }, fresh).state, 'label_created')
})

test('an old part-shipped order whose shipped boxes all arrived doesn’t promise the rest is coming', () => {
  const arrived = shipmentsFromFulfillments([box(BOX_1, { number: '1', createdAt: '2021-03-02T15:00:00Z', displayStatus: 'DELIVERED', deliveredAt: '2021-03-05T18:00:00Z' })])
  const old = deliverySummary({ fulfillmentStatus: 'PARTIALLY_FULFILLED', cancelled: false, unshipped: 1, placedAt: '2021-03-01T00:00:00Z' }, arrived)
  assert.deepEqual([old.state, old.label, old.detail], ['shipped', 'Partly delivered', 'Everything that shipped has arrived. Some items aren’t marked shipped. If you’re missing anything, call us.'])
  const recent = deliverySummary({ fulfillmentStatus: 'PARTIALLY_FULFILLED', cancelled: false, unshipped: 1, placedAt: new Date(Date.now() - 5 * 86_400_000).toISOString() }, arrived)
  assert.equal(recent.state, 'partly_delivered')
  assert.match(recent.detail, /ships separately/)
})

test('the overall state as boxes ship and arrive', () => {
  const s = (statuses) => shipmentsFromFulfillments(statuses.map((d, i) => box(i ? BOX_2 : BOX_1, { number: `10${i}`, displayStatus: d, deliveredAt: d === 'DELIVERED' ? new Date().toISOString() : null })))
  const state = (fulfillmentStatus, shipments, extra = {}) => deliverySummary({ fulfillmentStatus, cancelled: false, ...extra }, shipments).state
  assert.equal(state('UNFULFILLED', []), 'preparing')
  assert.equal(state('PARTIALLY_FULFILLED', s(['IN_TRANSIT'])), 'partly_shipped')
  assert.equal(state('FULFILLED', s(['IN_TRANSIT', 'LABEL_PRINTED'])), 'on_its_way')
  assert.equal(state('FULFILLED', s(['DELIVERED', 'IN_TRANSIT'])), 'partly_delivered')
  assert.equal(state('PARTIALLY_FULFILLED', s(['DELIVERED'])), 'partly_delivered', 'delivered, with more still to ship')
  assert.equal(
    deliverySummary({ fulfillmentStatus: 'PARTIALLY_FULFILLED', cancelled: false }, s(['DELIVERED'])).detail,
    'Everything that has shipped so far has arrived. The rest of your order ships separately, with its own tracking number.',
    'nothing is said to be on the way when nothing is',
  )
  assert.match(deliverySummary({ fulfillmentStatus: 'PARTIALLY_FULFILLED', cancelled: false }, s(['DELIVERED', 'IN_TRANSIT'])).detail, /More are on the way/)
  assert.equal(state('FULFILLED', s(['DELIVERED', 'DELIVERED'])), 'delivered')
  assert.equal(deliverySummary({ fulfillmentStatus: 'FULFILLED', cancelled: true }, s(['DELIVERED'])).state, 'cancelled')
  assert.ok(deliverySummary({ fulfillmentStatus: 'PARTIALLY_FULFILLED', cancelled: false }, s(['IN_TRANSIT'])).multipleBoxes, 'more to ship counts as more than one box')
})

test('a cancelled fulfillment is kept for staff, faded, and left out for the customer', () => {
  const shipments = shipmentsFromFulfillments([box(BOX_1, { number: '1', status: 'CANCELLED', displayStatus: 'CANCELED' }), box(BOX_2, { number: '2' })])
  assert.deepEqual(shipments.map((s) => [s.id, s.cancelled]), [[BOX_2, false], [BOX_1, true]], 'cancelled ones last')
  assert.deepEqual(liveShipments(shipments).map((s) => s.id), [BOX_2])
  assert.equal(boxCount(shipments), 1)
})

test('Shopify saying delivered late, steps, estimates, and statuses it adds later', () => {
  const [late] = shipmentsFromFulfillments([box(BOX_1, { number: '1', displayStatus: 'IN_TRANSIT', deliveredAt: '2026-12-06T06:36:40Z' })])
  assert.equal(late.stage, 'delivered')
  assert.equal(stepOf(late.stage), 3)
  const [unknown] = shipmentsFromFulfillments([box(BOX_1, { number: '1', displayStatus: 'SOMETHING_NEW' })])
  assert.equal(unknown.stage, 'shipped', 'an unknown status still shows the box as shipped')
  const two = shipmentsFromFulfillments([box(BOX_1, { number: '1', estimatedDeliveryAt: '2026-12-10T19:15:00Z' }), box(BOX_2, { number: '2', estimatedDeliveryAt: '2026-12-11T19:15:00Z' })])
  assert.equal(lastExpectedDelivery(two), '2026-12-11T19:15:00Z')
})

test('whatever is stored, parsing never throws, and only https links are kept', () => {
  for (const junk of [null, undefined, 'x', 5, {}, [null], [{}], [{ id: 1 }], { nodes: [{ id: 'gid://shopify/Fulfillment/1' }] }]) {
    assert.doesNotThrow(() => shipmentsFromFulfillments(junk))
  }
  const [s] = shipmentsFromFulfillments([box(BOX_1, { number: '549519423899', url: 'javascript:alert(1)' })])
  assert.equal(s.packages[0].url, 'https://www.fedex.com/fedextrack/?trknbr=549519423899', 'a bad link from Shopify falls back to the carrier’s own')
  const [other] = shipmentsFromFulfillments([box(BOX_1, { number: 'ABC123', company: 'Other', url: null })])
  assert.equal(other.packages[0].url, null, 'an unknown carrier with no link has none')
  assert.equal(other.carrier, null)
})

test('carriers: names and links for the ones Thermo uses', () => {
  assert.equal(carrierName('FedEx'), 'FedEx')
  assert.equal(carrierName('Estes'), 'Estes')
  assert.equal(carrierName('Other'), null)
  assert.equal(trackingLink({ company: 'UPS', number: '1Z 999' }), 'https://www.ups.com/track?tracknum=1Z%20999')
  assert.equal(trackingLink({ company: 'Saia', number: '123', url: 'https://www.saia.com/track/details;pro=123' }), 'https://www.saia.com/track/details;pro=123')
  assert.equal(trackingLink({ company: 'FedEx', number: '' }), null)
})
