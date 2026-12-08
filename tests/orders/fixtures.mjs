// Shared test data for order tracking: an order shaped like the real ones in the Shopify copy (checked
// read-only on 2026-12-08: Thermo makes one fulfillment per box, a few seconds apart, each with one
// FedEx tracking number; 77 of 412 shipped orders had more than one), with made-up names, numbers
// and addresses.
import { randomUUID } from 'node:crypto'
import { json } from '../helpers.mjs'

export const ORDER_GID = 'gid://shopify/Order/7186116673606'
export const ORDER_ID = '7186116673606'
export const BOX_1 = 'gid://shopify/Fulfillment/6526493655110'
export const BOX_2 = 'gid://shopify/Fulfillment/6526494867526'

const ago = (ms) => new Date(Date.now() - ms).toISOString()
const MIN = 60_000

/** A fulfillment (one box) as the sync stores it. */
export function box(id, { number, createdAt = ago(10 * MIN), displayStatus = 'IN_TRANSIT', deliveredAt = null, estimatedDeliveryAt = ago(-2 * 86_400_000), items = [], events = [], status = 'SUCCESS', company = 'FedEx', url } = {}) {
  return {
    id,
    name: `#7173-F${id.endsWith('5110') ? 1 : 2}`,
    status,
    displayStatus,
    createdAt,
    updatedAt: createdAt,
    inTransitAt: createdAt,
    deliveredAt,
    estimatedDeliveryAt,
    trackingInfo: number ? [{ company, number, url: url === undefined ? `https://www.fedex.com/fedextrack/?trknbr=${number}` : url }] : [],
    fulfillmentLineItems: { nodes: items.map(([quantity, title, variantTitle]) => ({ id: `gid://shopify/FulfillmentLineItem/${randomUUID()}`, quantity, lineItem: { id: `gid://shopify/LineItem/${title}`, title, variantTitle, sku: null } })) },
    events: { nodes: events.map(([status, happenedAt, message, city, province]) => ({ id: randomUUID(), status, happenedAt, message, city, province, country: 'United States', estimatedDeliveryAt: null })) },
  }
}

/** The order as Shopify's Admin API returns it (ORDER_NODE_FIELDS), two boxes shipped. */
export function orderNode({ email = 'dana.lopez@example.com', phone = '+18135550199', boxes, fulfillmentStatus = 'FULFILLED', test = false, cancelledAt = null, updatedAt = new Date().toISOString(), unfulfilled = 0 } = {}) {
  return {
    id: ORDER_GID,
    legacyResourceId: ORDER_ID,
    name: '#7173',
    number: 7173,
    email,
    phone,
    test,
    createdAt: ago(3 * 86_400_000),
    updatedAt,
    processedAt: ago(3 * 86_400_000),
    cancelledAt,
    displayFinancialStatus: 'PAID',
    displayFulfillmentStatus: fulfillmentStatus,
    currencyCode: 'USD',
    subtotalPriceSet: { shopMoney: { amount: '412.00', currencyCode: 'USD' } },
    totalPriceSet: { shopMoney: { amount: '455.17', currencyCode: 'USD' } },
    currentTotalPriceSet: { shopMoney: { amount: '455.17', currencyCode: 'USD' } },
    totalTaxSet: { shopMoney: { amount: '28.17', currencyCode: 'USD' } },
    totalShippingPriceSet: { shopMoney: { amount: '15.00', currencyCode: 'USD' } },
    totalDiscountsSet: { shopMoney: { amount: '0.00', currencyCode: 'USD' } },
    totalOutstandingSet: { shopMoney: { amount: '0.00', currencyCode: 'USD' } },
    shippingAddress: { firstName: 'Dana', lastName: 'Lopez', name: 'Dana Lopez', address1: '12 Bay St', city: 'Simi Valley', provinceCode: 'CA', zip: '93065', phone: '805-555-0142' },
    billingAddress: { firstName: 'Dana', lastName: 'Lopez', name: 'Dana Lopez', phone: '805-555-0142' },
    customer: { id: 'gid://shopify/Customer/1', displayName: 'Dana Lopez', defaultEmailAddress: { emailAddress: email } },
    lineItems: {
      nodes: [
        { id: 'gid://shopify/LineItem/1', title: 'Crazy Seal', variantTitle: '1 Gallon / White', quantity: 5, currentQuantity: 5, unfulfilledQuantity: unfulfilled, discountedTotalSet: { shopMoney: { amount: '300.00' } } },
        { id: 'gid://shopify/LineItem/2', title: 'Crazy Cloth', variantTitle: '324 FT', quantity: 1, currentQuantity: 1, unfulfilledQuantity: 0, discountedTotalSet: { shopMoney: { amount: '112.00' } } },
      ],
    },
    fulfillments:
      boxes ??
      [
        box(BOX_1, { number: '549519423899', displayStatus: 'OUT_FOR_DELIVERY', items: [[5, 'Crazy Seal', '1 Gallon / White']], events: [['OUT_FOR_DELIVERY', ago(60 * MIN), 'Out for Delivery', 'SUN VALLEY', 'CA'], ['IN_TRANSIT', ago(20 * 60 * MIN), 'Departed from FedEx Facility', 'BLOOMINGTON', 'CA']] }),
        box(BOX_2, { number: '549519423903', displayStatus: 'DELIVERED', deliveredAt: ago(90 * MIN), createdAt: ago(10 * MIN - 15_000), items: [[1, 'Crazy Cloth', '324 FT']], events: [['DELIVERED', ago(90 * MIN), 'Signature Service not requested.', 'Simi Valley', 'CA']] }),
      ],
  }
}

/** The shopify_orders row the sync would store for a node (the columns the order screens read). */
export function orderRowFor(node) {
  const money = (bag) => (bag?.shopMoney?.amount == null ? null : Number(bag.shopMoney.amount))
  return {
    id: randomUUID(),
    shopify_id: node.id,
    legacy_resource_id: node.legacyResourceId,
    name: node.name,
    number: node.number,
    email: node.email,
    customer_email: node.customer?.defaultEmailAddress?.emailAddress ?? node.email,
    phone: node.phone,
    customer_shopify_id: node.customer?.id ?? null,
    financial_status: node.displayFinancialStatus,
    fulfillment_status: node.displayFulfillmentStatus,
    cancelled_at: node.cancelledAt,
    processed_at: node.processedAt,
    shopify_created_at: node.createdAt,
    shopify_updated_at: node.updatedAt,
    currency: 'USD',
    subtotal_price: money(node.subtotalPriceSet),
    total_price: money(node.totalPriceSet),
    current_total_price: money(node.currentTotalPriceSet),
    total_tax: money(node.totalTaxSet),
    total_shipping: money(node.totalShippingPriceSet),
    total_discounts: money(node.totalDiscountsSet),
    total_refunded: 0,
    total_outstanding: money(node.totalOutstandingSet),
    shipping_address: node.shippingAddress,
    billing_address: node.billingAddress,
    fulfillments: node.fulfillments,
    test: node.test,
    synced_at: new Date().toISOString(),
    deleted_at: null,
    payload: node,
  }
}

export function lineItemRowsFor(node) {
  return node.lineItems.nodes.map((li, i) => ({
    id: i + 1,
    shopify_id: li.id,
    order_shopify_id: node.id,
    title: li.title,
    variant_title: li.variantTitle,
    quantity: li.quantity,
    current_quantity: li.currentQuantity,
    unfulfilled_quantity: li.unfulfilledQuantity,
    discounted_total: Number(li.discountedTotalSet.shopMoney.amount),
  }))
}

/** upsert_shopify_orders (019b), enough for these tests: the row and its line items, newest wins. */
export function upsertShopifyOrders({ p_orders }, db) {
  let written = 0
  for (const { line_items = [], ...row } of p_orders) {
    const rows = db.rows('shopify_orders')
    const stored = rows.find((r) => r.shopify_id === row.shopify_id)
    if (stored && stored.shopify_updated_at && Date.parse(row.shopify_updated_at) < Date.parse(stored.shopify_updated_at)) continue
    if (stored) Object.assign(stored, structuredClone(row))
    else rows.push({ id: randomUUID(), deleted_at: null, ...structuredClone(row) })
    const lines = db.rows('shopify_order_line_items')
    lines.splice(0, lines.length, ...lines.filter((l) => l.order_shopify_id !== row.shopify_id), ...line_items.map((li, i) => ({ id: i + 1, ...structuredClone(li) })))
    written++
  }
  return written
}

/** A fetch that answers Shopify's token exchange and ORDER_BY_ID_QUERY with `current()`. */
export function shopifyFetch(current) {
  return (url) => {
    if (url.includes('/admin/oauth/access_token')) return json({ access_token: 'tok', expires_in: 86400 })
    if (url.includes('/graphql.json')) {
      shopifyFetch.calls = (shopifyFetch.calls ?? 0) + 1
      return json({ data: { order: current() } })
    }
  }
}
