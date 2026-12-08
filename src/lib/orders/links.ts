import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Signed links to a customer's order page (/order-status/<order id>/?t=…):
 * no login, but not guessable. Same idea as the warranty certificate links
 * (src/lib/warranty/certificate.ts): an HMAC of the order's id, so a link
 * can't be made for an order by counting up ids.
 *
 * The id in the address is Shopify's number for the order (the digits at the
 * end of gid://shopify/Order/…), which our copy keeps as legacy_resource_id.
 *
 * The links never expire, so they work from old emails. To cut off links that
 * got out, change ORDER_PAGE_SECRET and move the old value to
 * ORDER_PAGE_SECRET_PREVIOUS: old links keep working until that is removed.
 * Without ORDER_PAGE_SECRET the links are signed with PDF_SECRET (the
 * certificate's), then SUPABASE_SECRET_KEY, each under its own label so a
 * certificate token can never open an order page.
 */

const LABEL = 'order-page:v1:'

function secret(): string {
  return process.env.ORDER_PAGE_SECRET || process.env.PDF_SECRET || process.env.SUPABASE_SECRET_KEY || ''
}

function sign(orderId: string, key: string): string {
  return createHmac('sha256', key).update(`${LABEL}${orderId}`).digest('base64url').slice(0, 32)
}

/**
 * Shopify's number for an order, from its gid (gid://shopify/Order/123) or
 * the number itself ("123"). Null for anything else.
 */
export function orderPageId(order: string | null | undefined): string | null {
  const value = String(order ?? '').trim()
  const match = /^(?:gid:\/\/shopify\/Order\/)?(\d{1,20})$/.exec(value)
  return match ? match[1] : null
}

/** The token for an order's page, or null when the id isn't an order's or no signing secret is set. */
export function orderPageToken(order: string): string | null {
  const id = orderPageId(order)
  const key = secret()
  return id && key ? sign(id, key) : null
}

/** True for a token made for this order with the current secret, or the one before it. */
export function verifyOrderPageToken(order: string, token: string | null | undefined): boolean {
  const id = orderPageId(order)
  const key = secret()
  if (!id || !key || typeof token !== 'string' || !token) return false
  const given = Buffer.from(token)
  const matches = (k: string) => {
    const expected = Buffer.from(sign(id, k))
    return expected.length === given.length && timingSafeEqual(expected, given)
  }
  const previous = process.env.ORDER_PAGE_SECRET_PREVIOUS
  return matches(key) || Boolean(previous && matches(previous))
}

/**
 * The order page's path on the site, e.g. /order-status/123/?t=…, or null
 * when no link can be made (see orderPageToken).
 */
export function orderPagePath(order: string): string | null {
  const id = orderPageId(order)
  const token = id ? orderPageToken(id) : null
  return id && token ? `/order-status/${id}/?t=${token}` : null
}

/**
 * The full address of the customer's order page, for emails, texts and the
 * website assistant. Takes Shopify's order gid (gid://shopify/Order/123) or
 * its number ("123"). Null when no link can be made: fall back to Shopify's
 * order status page then.
 */
export function orderPageUrl(order: string): string | null {
  const path = orderPagePath(order)
  if (!path) return null
  const base = (process.env.NEXT_PUBLIC_SITE_URL || 'https://crazyseal.com').replace(/\/$/, '')
  return `${base}${path}`
}
