import { shopifyAdminGraphql } from '@/lib/shopify/admin'

/**
 * Shopify's own order status page for an order (Order.statusPageUrl), read
 * from Shopify. The quote order confirmation gives it as a second link beside
 * our order page (src/lib/quotes/order-links.ts), and our order page offers it
 * while an order isn't in our copy yet (loadOrderPage in customer-order.ts).
 * Read only: nothing is written.
 */

const ORDER_STATUS_PAGE = /* GraphQL */ `
  query OrderStatusPage($id: ID!) {
    order(id: $id) {
      id
      statusPageUrl
    }
  }
`

/** Shopify's order status page for an order gid. Null when Shopify can't be asked or has none. Never throws. */
export async function shopifyStatusPageUrl(shopifyOrderId: string): Promise<string | null> {
  if (!/^gid:\/\/shopify\/Order\/\d+$/.test(shopifyOrderId)) return null
  try {
    const data = await shopifyAdminGraphql<{ order: { id: string; statusPageUrl: string | null } | null }>(ORDER_STATUS_PAGE, { id: shopifyOrderId })
    const url = data.order?.statusPageUrl ?? null
    return url && /^https:\/\//.test(url) ? url : null
  } catch (err) {
    console.error('[orders] Shopify order status page lookup failed', shopifyOrderId, err instanceof Error ? err.message : err)
    return null
  }
}
