import { orderNumberVariants } from '@/lib/pro/status'
import { createAdminClient } from '@/lib/supabase/admin'

/**
 * Looks a warranty registration's order number up in the local copy of
 * Shopify orders (columns in supabase/migrations/040_warranty_order_check.sql).
 *
 * The result is recorded on the registration and shown to staff on its page
 * in the admin; it never refuses a registration by itself, and nothing the
 * customer sees or is emailed changes. Many real customers buy through a dealer
 * and have no Shopify order, and the copy doesn't reach back to every old
 * order, so "not found" means "check this one", not "fake".
 */

export type OrderCheck = 'matched' | 'matched_other' | 'not_found' | 'unchecked'

export interface OrderCheckResult {
  order_check: OrderCheck
  order_checked_at: string
  order_shopify_id: string | null
}

export const ORDER_CHECK_LABEL: Record<OrderCheck, string> = {
  matched: 'Found in Shopify, bought with this email',
  matched_other: 'Found in Shopify, bought with a different email',
  not_found: 'Not found in Shopify orders. Check before approving',
  unchecked: 'Could not be checked',
}

interface OrderRow {
  shopify_id: string
  email: string | null
  customer_email: string | null
  test: boolean | null
  cancelled_at: string | null
}

export async function checkWarrantyOrder(orderNumber: string, email: string): Promise<OrderCheckResult> {
  const at = new Date().toISOString()
  const variants = orderNumberVariants(orderNumber)
  if (!variants.length) return { order_check: 'not_found', order_checked_at: at, order_shopify_id: null }
  try {
    const { data, error } = await createAdminClient()
      .from('shopify_orders')
      .select('shopify_id, email, customer_email, test, cancelled_at')
      .in('name', variants)
      .is('deleted_at', null)
      .limit(5)
    if (error) throw new Error(error.message)
    // A test order or a cancelled one isn't a purchase.
    const orders = ((data ?? []) as OrderRow[]).filter((o) => !o.test && !o.cancelled_at)
    if (!orders.length) return { order_check: 'not_found', order_checked_at: at, order_shopify_id: null }
    const wanted = email.trim().toLowerCase()
    const same = orders.find((o) => [o.email, o.customer_email].some((e) => e && e.trim().toLowerCase() === wanted))
    return {
      order_check: same ? 'matched' : 'matched_other',
      order_checked_at: at,
      order_shopify_id: (same ?? orders[0]).shopify_id,
    }
  } catch (err) {
    console.error('[warranty] order check failed', err)
    return { order_check: 'unchecked', order_checked_at: at, order_shopify_id: null }
  }
}

/**
 * What the check recorded for a registration, for the admin. Null when it was
 * registered before the check existed, or the columns aren't in the database
 * yet (migration 040 not applied): the admin then simply doesn't show a line.
 */
export async function recordedOrderCheck(registrationId: string): Promise<OrderCheck | null> {
  const { data, error } = await createAdminClient()
    .from('warranty_registrations')
    .select('order_check')
    .eq('id', registrationId)
    .maybeSingle<{ order_check: string | null }>()
  if (error || !data?.order_check) return null
  return data.order_check in ORDER_CHECK_LABEL ? (data.order_check as OrderCheck) : null
}
