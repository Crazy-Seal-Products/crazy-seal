import { orderPageUrl } from '@/lib/orders/links'
import { shopifyStatusPageUrl } from '@/lib/orders/shopify-status'

/**
 * Where a buyer follows their order and its tracking, for the order
 * confirmation a paid quote sends (src/lib/quotes/confirmation.ts): both
 * Crazy Seal's own signed order page (/order-status/<id>/?t=…,
 * src/lib/orders/links.ts), the main link, and Shopify's order status page,
 * a second one.
 *
 * The confirmation can go out before the order reaches our copy of Shopify
 * (the app can find the paid draft before the webhook copies the order). Our
 * page copies that one order from Shopify when it's opened, or says it's
 * still being set up and offers Shopify's page meanwhile (loadOrderPage in
 * src/lib/orders/customer-order.ts).
 */

export interface OrderLinks {
  /** Our order page, or null when no link can be signed (no signing secret set). */
  page: string | null
  /** Shopify's order status page, or null when Shopify can't be asked or has none. */
  shopify: string | null
}

/** Both links for an order, by its Shopify gid. Never throws. */
export async function orderLinks(order: { shopifyOrderId: string }): Promise<OrderLinks> {
  return { page: orderPageUrl(order.shopifyOrderId), shopify: await shopifyStatusPageUrl(order.shopifyOrderId) }
}
