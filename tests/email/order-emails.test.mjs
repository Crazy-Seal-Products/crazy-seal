// The "your order is on its way" email, character for character, as Crazy Seal approved it
// (golden-order-emails.json). It has its own snapshot file, beside golden-emails.json, so the emails
// other work changes don't collide with it. Three cases: the first email for an order that shipped in
// two boxes, the first box of an order with more to ship, and a later box.
//
// If this fails, the email's recipient, subject or body changed. That is only right when Crazy Seal
// asked for the change: then run it with UPDATE_GOLDEN=1 to write the new snapshot, and say so in the
// commit.
import test, { mock } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { box, BOX_1, BOX_2, orderNode } from '../orders/fixtures.mjs'

process.env.NEXT_PUBLIC_SITE_URL = 'https://crazyseal.com'
process.env.PDF_SECRET = 'render-secret'
delete process.env.ORDER_PAGE_SECRET

const { shipmentEmail } = await import('@/lib/orders/shipment-email')
const { shipmentsFromFulfillments } = await import('@/lib/orders/shipments')

const file = path.join(import.meta.dirname, 'golden-order-emails.json')

function render() {
  const first = box(BOX_1, { number: '549519423899', createdAt: '2026-12-02T20:29:07Z', displayStatus: 'IN_TRANSIT', estimatedDeliveryAt: '2026-12-08T22:50:00Z', items: [[5, 'Crazy Seal', '1 Gallon / White'], [1, 'Crazy Clean', '1 Gallon / Clear']] })
  const second = box(BOX_2, { number: '549519423903', createdAt: '2026-12-02T20:29:21Z', displayStatus: 'IN_TRANSIT', estimatedDeliveryAt: '2026-12-06T02:00:00Z', items: [[1, 'Crazy Cloth', '324 FT']] })
  const both = orderNode({ boxes: [first, second] })
  const partial = orderNode({ boxes: [first], fulfillmentStatus: 'PARTIALLY_FULFILLED', unfulfilled: 1 })
  const later = orderNode({ boxes: [first, second] })
  const only = (node, ids) => shipmentsFromFulfillments(node.fulfillments).filter((s) => ids.includes(s.id))
  const shape = (m) => ({ to: m.to, subject: m.subject, html: m.html })
  return {
    'two boxes shipped together': shape(shipmentEmail(both, only(both, [BOX_1, BOX_2]))),
    'first box, more to ship': shape(shipmentEmail(partial, only(partial, [BOX_1]))),
    'a later box': shape(shipmentEmail(later, only(later, [BOX_2]))),
  }
}

test('the on-its-way email is exactly as approved', () => {
  // The boxes' dates are fixed, so the day is too (a box with no news for a month reads differently).
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-08T12:00:00Z') })
  let now
  try {
    now = render()
  } finally {
    mock.timers.reset()
  }
  if (process.env.UPDATE_GOLDEN === '1') writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`)
  const golden = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual(Object.keys(now), Object.keys(golden))
  for (const [name, email] of Object.entries(golden)) {
    for (const field of ['to', 'subject', 'html']) assert.equal(now[name][field], email[field], `${name}: ${field}`)
  }
})
