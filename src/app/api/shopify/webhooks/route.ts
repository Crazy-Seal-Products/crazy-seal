import { createHmac, timingSafeEqual } from 'node:crypto'
import { after, NextRequest, NextResponse } from 'next/server'
import { deliverDue } from '@/lib/outbox'
import { queueShipmentEmailsQuietly, shipmentEmailPlan } from '@/lib/orders/shipment-email'
import { fetchAndUpsertCustomer, fetchAndUpsertOrder, markShopifyDeleted } from '@/lib/shopify/sync'
import { gidFromRest, type ShopifyOrderNode } from '@/lib/shopify/commerce-map'
import { confirmQuoteOrders } from '@/lib/quotes/confirmation'
import { createAdminClient } from '@/lib/supabase/admin'

export const runtime = 'nodejs'
/** Room for the shipment email's short wait after the answer (emailAboutShipments). */
export const maxDuration = 120

/** The longest the shipment email waits for more boxes of the same burst. */
const MAX_SETTLE_WAIT_MS = 75_000

/**
 * After the answer: the "on its way" email for boxes that just shipped
 * (src/lib/orders/shipment-email.ts). Thermo ships each box as its own
 * fulfillment a few seconds apart, and each one sends a webhook, so this
 * waits until the newest box is a minute old, reads the order again, and
 * emails about every box not emailed about yet: the boxes of one burst go in
 * one email, and the webhooks that come after find them already claimed.
 */
function emailAboutShipments(orderId: string, node: ShopifyOrderNode | null) {
  if (!node) return
  const plan = shipmentEmailPlan(node)
  if (!plan) return
  after(async () => {
    let current: ShopifyOrderNode = node
    if (plan.waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(plan.waitMs, MAX_SETTLE_WAIT_MS)))
      current = (await fetchAndUpsertOrder(orderId).catch(() => null)) ?? node
    }
    const ids = await queueShipmentEmailsQuietly(current)
    if (ids.length) await deliverDue({ ids })
  })
}

function webhookSecret() {
  return process.env.SHOPIFY_WEBHOOK_SECRET || process.env.SHOPIFY_CLIENT_SECRET || ''
}

function verifyHmac(rawBody: string, header: string | null) {
  const secret = webhookSecret()
  if (!secret || !header) return false
  const digest = createHmac('sha256', secret).update(rawBody, 'utf8').digest('base64')
  const a = Buffer.from(digest)
  const b = Buffer.from(header)
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

/**
 * Notes that a genuine webhook arrived and was applied to the local copy
 * (shopify_sync_state, resource 'webhooks'), so the health check can say when
 * Shopify has gone quiet. The webhooks were found not to be arriving at all,
 * with nothing to show it. Noted after the write, so a webhook whose write
 * failed doesn't count. Never fails the webhook.
 */
async function noteWebhookReceived(topic: string) {
  try {
    const { error } = await createAdminClient()
      .from('shopify_sync_state')
      .upsert({ resource: 'webhooks', cursor: topic.slice(0, 80) || null, updated_at: new Date().toISOString() }, { onConflict: 'resource' })
    if (error) console.error('[shopify/webhooks] could not note the delivery:', error.message)
  } catch (err) {
    console.error('[shopify/webhooks] could not note the delivery:', err)
  }
}

export async function POST(request: NextRequest) {
  const raw = await request.text()
  const hmac = request.headers.get('x-shopify-hmac-sha256')
  if (!verifyHmac(raw, hmac)) {
    return NextResponse.json({ error: 'Invalid HMAC' }, { status: 401 })
  }

  const topic = (request.headers.get('x-shopify-topic') || '').toLowerCase()
  let payload: { admin_graphql_api_id?: string; id?: number | string }
  try {
    payload = JSON.parse(raw || '{}')
  } catch {
    // Signed by Shopify but not JSON: nothing to act on, and retrying won't change it.
    return NextResponse.json({ ok: true, skipped: true })
  }

  // Handled (written, or nothing to write): noted, then answered.
  const handled = async (body: Record<string, unknown>) => {
    await noteWebhookReceived(topic)
    return NextResponse.json(body)
  }

  try {
    if (topic.startsWith('customers/')) {
      const id = gidFromRest('Customer', payload)
      if (!id) return handled({ ok: true, skipped: true })
      if (topic === 'customers/delete') {
        await markShopifyDeleted('shopify_customers', id)
      } else {
        await fetchAndUpsertCustomer(id)
      }
      return handled({ ok: true })
    }

    if (topic.startsWith('orders/')) {
      const id = gidFromRest('Order', payload)
      if (!id) return handled({ ok: true, skipped: true })
      if (topic === 'orders/delete') {
        await markShopifyDeleted('shopify_orders', id)
      } else {
        emailAboutShipments(id, await fetchAndUpsertOrder(id))
        // A paid order can turn a quote staff sent into ordered (link_quote_order): its buyer gets
        // the order confirmation, after Shopify has its answer.
        after(() => confirmQuoteOrders({ orderIds: [id] }).then(() => undefined))
      }
      return handled({ ok: true })
    }

    // A box shipped or moved (fulfillments/create, fulfillments/update, fulfillment_events/create):
    // the whole order again, which carries every box.
    if (topic.startsWith('fulfillments/') || topic.startsWith('fulfillment_events/')) {
      const orderId = (payload as { order_id?: number | string }).order_id
      const id = orderId != null && /^\d+$/.test(String(orderId)) ? `gid://shopify/Order/${orderId}` : null
      if (!id) return handled({ ok: true, skipped: true })
      emailAboutShipments(id, await fetchAndUpsertOrder(id))
      return handled({ ok: true })
    }

    return handled({ ok: true, ignored: topic })
  } catch (err) {
    console.error('[shopify/webhooks]', topic, err)
    return NextResponse.json({ error: 'Webhook handler failed' }, { status: 500 })
  }
}
