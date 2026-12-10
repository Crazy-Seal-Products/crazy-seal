import { shopifyAdminGraphql } from '@/lib/shopify/admin'

/**
 * Where a buyer follows their order and its tracking, for the order
 * confirmation a paid quote sends (src/lib/quotes/confirmation.ts).
 *
 * ─── THE ONE PLACE TO SWITCH TO OUR OWN ORDER PAGE ───
 * Today this is Shopify's order status page (Order.statusPageUrl, read from
 * Shopify). Wave 1's order tracking work (branch wave1/6-order-tracking)
 * adds Crazy Seal's own signed order page and its helper
 * `orderPageUrl(order: string): string | null` in src/lib/orders/links.ts
 * (null when it can't sign one). Once that is merged, make orderStatusLink's
 * first line:
 *
 *   const ours = orderPageUrl(order.shopifyOrderId); if (ours) return ours
 *
 * (import { orderPageUrl } from '@/lib/orders/links') and keep the Shopify
 * page below as the fallback. Nothing else needs to change.
 */

const ORDER_STATUS_PAGE = /* GraphQL */ `
  query QuoteOrderStatusPage($id: ID!) {
    order(id: $id) {
      id
      statusPageUrl
    }
  }
`

/** The order's tracking page for its buyer, or null when there's none to give (the email then says tracking will follow). */
export async function orderStatusLink(order: { shopifyOrderId: string }): Promise<string | null> {
  return shopifyStatusPageUrl(order.shopifyOrderId)
}

/** Shopify's order status page (read only). Null when Shopify can't be asked or has none. */
async function shopifyStatusPageUrl(shopifyOrderId: string): Promise<string | null> {
  if (!/^gid:\/\/shopify\/Order\/\d+$/.test(shopifyOrderId)) return null
  try {
    const data = await shopifyAdminGraphql<{ order: { id: string; statusPageUrl: string | null } | null }>(ORDER_STATUS_PAGE, { id: shopifyOrderId })
    const url = data.order?.statusPageUrl ?? null
    return url && /^https:\/\//.test(url) ? url : null
  } catch (err) {
    console.error('[quotes] order status page lookup failed', shopifyOrderId, err)
    return null
  }
}
