// Shipments from the stored Shopify fulfillments: boxes, tracking links, where each box is, and the
// order's overall state, as the admin, the portal, the order page, the email and the assistant show it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { box, BOX_1, BOX_2, orderNode } from './fixtures.mjs'

const { boxCount, deliverySummary, liveShipments, shipmentsFromFulfillments, stepOf, lastExpectedDelivery } = await import('@/lib/orders/shipments')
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

test('two fulfillments with the same tracking number are one box', () => {
  const shipments = shipmentsFromFulfillments([box(BOX_1, { number: '549519424233' }), box(BOX_2, { number: '549519424233' })])
  assert.equal(shipments.length, 2)
  assert.equal(boxCount(shipments), 1)
})

test('the overall state as boxes ship and arrive', () => {
  const s = (statuses) => shipmentsFromFulfillments(statuses.map((d, i) => box(i ? BOX_2 : BOX_1, { number: `10${i}`, displayStatus: d, deliveredAt: d === 'DELIVERED' ? new Date().toISOString() : null })))
  const state = (fulfillmentStatus, shipments, extra = {}) => deliverySummary({ fulfillmentStatus, cancelled: false, ...extra }, shipments).state
  assert.equal(state('UNFULFILLED', []), 'preparing')
  assert.equal(state('PARTIALLY_FULFILLED', s(['IN_TRANSIT'])), 'partly_shipped')
  assert.equal(state('FULFILLED', s(['IN_TRANSIT', 'LABEL_PRINTED'])), 'on_its_way')
  assert.equal(state('FULFILLED', s(['DELIVERED', 'IN_TRANSIT'])), 'partly_delivered')
  assert.equal(state('PARTIALLY_FULFILLED', s(['DELIVERED'])), 'partly_delivered', 'delivered, with more still to ship')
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
