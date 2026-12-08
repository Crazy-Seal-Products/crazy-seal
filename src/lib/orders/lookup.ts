import { SUPPORT_PHONE } from '@/lib/pro/config'
import { overLimit, type RateRule } from '@/lib/security/rate-limit'
import { createAdminClient } from '@/lib/supabase/admin'

/**
 * Finding a customer's order from what they know: its order number plus the
 * email (or phone) on the order. Used by "Track your order" on the website
 * (/track-order/) and the website assistant's order lookup.
 *
 * The order number alone proves nothing (they run 7001, 7002…), so an order
 * is only found when the number and the contact detail both match it. The
 * answer is the same "no match" whether the order doesn't exist or the email
 * is wrong, so nobody can use it to learn which order numbers exist or whose
 * they are. Tries are counted per caller, per order number and per contact
 * detail (whether or not anything matched), so guessing is slow from one
 * place and from many.
 */

export interface OrderContact {
  email?: string | null
  phone?: string | null
}

export interface FoundOrder {
  shopifyId: string
  /** Shopify's number for the order, the id in its order page address. */
  legacyId: string
  name: string
}

/** The number in what a customer typed: "#7173", "7173", "Order 7173", "order #7173". Null otherwise. */
export function parseOrderNumber(input: unknown): number | null {
  if (typeof input !== 'string' && typeof input !== 'number') return null
  const cleaned = String(input)
    .trim()
    .replace(/^order\s*/i, '')
    .replace(/^(no\.?|number)\s*/i, '')
    .replace(/^#\s*/, '')
  if (!/^\d{1,9}$/.test(cleaned)) return null
  const n = Number(cleaned)
  return n > 0 ? n : null
}

/**
 * The last ten digits of a phone number, or null when it has fewer than ten
 * or is a placeholder (all one digit, or counting up or down), which stores
 * and forms fill in and which would match many orders.
 */
export function phoneKey(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const digits = String(value).replace(/\D/g, '')
  if (digits.length < 10 || digits.length > 15) return null
  const key = digits.slice(-10)
  if (/^(\d)\1{9}$/.test(key) || '01234567890123456789'.includes(key) || '98765432109876543210'.includes(key)) return null
  return key
}

const lower = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase() : '')

interface OrderRow {
  shopify_id: string
  legacy_resource_id: string | null
  name: string
  email: string | null
  customer_email: string | null
  phone: string | null
  shipping_address: { phone?: string | null } | null
  billing_address: { phone?: string | null } | null
}

/** True when the email or phone given is one on the order. */
export function contactMatches(order: Pick<OrderRow, 'email' | 'customer_email' | 'phone' | 'shipping_address' | 'billing_address'>, contact: OrderContact): boolean {
  const email = lower(contact.email)
  if (email && [order.email, order.customer_email].some((e) => lower(e) === email)) return true
  const phone = phoneKey(contact.phone)
  if (phone && [order.phone, order.shipping_address?.phone, order.billing_address?.phone].some((p) => phoneKey(p) === phone)) return true
  return false
}

/**
 * The order with this number, when the email or phone given is on it; null
 * otherwise (no such order, a deleted one, or the wrong contact detail: the
 * caller can't tell which). Throws only when the database can't be read.
 */
export async function findOrderForCustomer(orderNumber: number, contact: OrderContact): Promise<FoundOrder | null> {
  const { data, error } = await createAdminClient()
    .from('shopify_orders')
    .select('shopify_id, legacy_resource_id, name, email, customer_email, phone, shipping_address, billing_address')
    .eq('number', orderNumber)
    .is('deleted_at', null)
    .limit(3)
  if (error) throw new Error(`shopify_orders: ${error.message}`)
  const match = ((data ?? []) as OrderRow[]).find((o) => contactMatches(o, contact))
  if (!match?.legacy_resource_id) return null
  return { shopifyId: match.shopify_id, legacyId: match.legacy_resource_id, name: match.name }
}

/**
 * How many lookups are allowed. Per caller (an IP, or a chat): enough for a
 * few typos. Per order number and per contact detail, an hour and a day:
 * enough for a family sharing a computer, and few enough that spreading
 * guesses over many IPs doesn't help. A dealer's email or phone is public on
 * the dealer finder and order numbers count up, so the daily cap is what
 * stops someone walking through a dealer's recent orders.
 */
export const LOOKUP_LIMITS: Record<'caller' | 'order' | 'contact' | 'orderDaily' | 'contactDaily', RateRule> = {
  caller: { max: 8, windowSeconds: 15 * 60 },
  order: { max: 10, windowSeconds: 60 * 60 },
  contact: { max: 10, windowSeconds: 60 * 60 },
  orderDaily: { max: 20, windowSeconds: 86_400 },
  contactDaily: { max: 20, windowSeconds: 86_400 },
}

/**
 * Counts one lookup against each caller (an IP, a chat) and says whether any
 * is over its limit. Checked before anything else (the website form checks it
 * before Turnstile), so a flood from one place is turned away without
 * counting against the order numbers and contact details it names.
 */
export async function callerOverLimit(callers: string[]): Promise<boolean> {
  return (await Promise.all(callers.map((caller) => overLimit('order-lookup', `caller:${caller}`, LOOKUP_LIMITS.caller)))).some(Boolean)
}

/**
 * Counts one lookup against the order number and the contact detail (an hour
 * and a day each) and says whether any is over its limit. Every try counts,
 * found or not, so the limit itself says nothing about what exists.
 */
export async function subjectOverLimit(orderNumber: number | null, contact: OrderContact): Promise<boolean> {
  const checks: Promise<boolean>[] = []
  if (orderNumber) {
    checks.push(overLimit('order-lookup', `order:${orderNumber}`, LOOKUP_LIMITS.order))
    checks.push(overLimit('order-lookup-day', `order:${orderNumber}`, LOOKUP_LIMITS.orderDaily))
  }
  const email = lower(contact.email)
  const phone = phoneKey(contact.phone)
  for (const key of [email ? `email:${email}` : null, phone ? `phone:${phone}` : null]) {
    if (!key) continue
    checks.push(overLimit('order-lookup', key, LOOKUP_LIMITS.contact))
    checks.push(overLimit('order-lookup-day', key, LOOKUP_LIMITS.contactDaily))
  }
  return (await Promise.all(checks)).some(Boolean)
}

/** Both: the callers, then the order number and contact detail. */
export async function lookupOverLimit(callers: string[], orderNumber: number | null, contact: OrderContact): Promise<boolean> {
  if (await callerOverLimit(callers)) return true
  return subjectOverLimit(orderNumber, contact)
}

/** What "no match" says, every time, whatever the reason. */
export const NO_MATCH_ANSWER = `We couldn’t find an order with that order number and email. Check both (use the email you checked out with) and try again, or call us at ${SUPPORT_PHONE}.`
