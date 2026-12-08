import { after } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { deliverDue, queue } from '@/lib/outbox'
import { toQuote } from './data'
import { quoteOrderConfirmationEmail, quoteRep } from './emails'
import { addQuoteEvent } from './events'
import { orderStatusLink } from './order-links'
import type { QuoteRow } from './types'

/**
 * The order confirmation for a quote a sales rep sent (the phone-call flow):
 * once the buyer pays and the quote turns ordered (link_quote_order, or the
 * app finding its draft paid), the buyer gets one email with the order
 * number, a link to follow the order and its tracking (orderStatusLink), the
 * notice that it may come in more than one box, and the warranty
 * registration link. Shopify still sends its own receipt.
 *
 * Only quotes staff handled in the phone-call flow (staffHandled: sent,
 * made in the staff builder, or taken by a rep by sending) and ordered in
 * the last CONFIRM_WINDOW_DAYS get one, so quotes ordered before this
 * existed, contractors' own portal orders and a Shopify history backfill
 * never email anyone. Each order is confirmed once: the email is queued in the outbox
 * under a key made of the quote and its order (a second caller's copy is the
 * same email), and an 'order_confirmation' line marks it done.
 *
 * Called from the Shopify order webhook (right after the order is copied),
 * the Shopify catch-up job (when webhooks don't arrive), and the staff quote
 * pages (confirmOrdersSoon), so a missed webhook delays it, never loses it.
 */

export const CONFIRM_WINDOW_DAYS = 7
/** How long a confirmation waits for its tracking link before it goes without one. */
export const TRACKING_WAIT_HOURS = 24
/**
 * A line that says staff took the quote to the customer in the phone-call flow: they emailed it
 * ('sent'), made it in the staff builder ('created' with flow 'staff_builder': a saved quote whose
 * checkout staff opened), a rep took a website quote by sending it (a 'note' with taken), or a send's
 * email failed with the pay link ready for the rep to text (a 'note' with send_failed and pay_link).
 * Only code from 2026-12-08 on writes these, so quotes ordered before it never get a confirmation.
 */
function staffHandled(e: { kind: string; data: Record<string, unknown> | null }): boolean {
  if (e.kind === 'sent') return true
  if (e.kind === 'created') return e.data?.flow === 'staff_builder'
  return e.kind === 'note' && (e.data?.taken === true || (e.data?.send_failed === true && e.data?.pay_link === true))
}

/** How many confirmations it queued. Never throws. */
export async function confirmQuoteOrders(opts: { orderIds?: string[]; now?: number; limit?: number } = {}): Promise<number> {
  try {
    return await confirm(opts)
  } catch (err) {
    console.error('[quotes] order confirmations failed', err)
    return 0
  }
}

async function confirm({ orderIds, now = Date.now(), limit = 25 }: { orderIds?: string[]; now?: number; limit?: number }): Promise<number> {
  if (orderIds && !orderIds.length) return 0
  const db = createAdminClient()
  let q = db
    .from('quotes')
    .select('*')
    .eq('status', 'ordered')
    .not('shopify_order_id', 'is', null)
    .gte('ordered_at', new Date(now - CONFIRM_WINDOW_DAYS * 86_400_000).toISOString())
  if (orderIds) q = q.in('shopify_order_id', orderIds)
  const { data, error } = await q.order('ordered_at', { ascending: false }).limit(limit * 4)
  if (error) throw new Error(`quotes: ${error.message}`)
  const quotes = (data ?? []).map((r) => toQuote(r as Record<string, unknown>))
  if (!quotes.length) return 0

  const { data: events, error: eventsError } = await db
    .from('quote_events')
    .select('quote_id, kind, data')
    .in(
      'quote_id',
      quotes.map((x) => x.id),
    )
    .in('kind', ['sent', 'order_confirmation', 'ordered', 'created', 'note'])
  if (eventsError) throw new Error(`quote_events: ${eventsError.message}`)
  const rows = (events ?? []) as { quote_id: string; kind: string; data: Record<string, unknown> | null }[]
  const due = quotes
    .filter((x) => rows.some((e) => e.quote_id === x.id && staffHandled(e)))
    .filter((x) => !rows.some((e) => e.quote_id === x.id && e.kind === 'order_confirmation' && e.data?.shopify_order_id === x.shopify_order_id))
    .slice(0, limit)

  let queuedCount = 0
  for (const quote of due) {
    const orderId = quote.shopify_order_id!
    const name = (await orderName(orderId)) ?? orderNameFromEvents(rows, quote) ?? 'your order'
    const [trackUrl, rep] = await Promise.all([orderStatusLink({ shopifyOrderId: orderId }), quoteRep(quote.rep_id)])
    // No tracking link this time (Shopify didn't answer): left for the next run, which comes with the
    // next webhook, staff page or Shopify catch-up, for up to TRACKING_WAIT_HOURS; after that it goes
    // without one ("we'll email your tracking numbers").
    if (!trackUrl && quote.ordered_at && now - Date.parse(quote.ordered_at) < TRACKING_WAIT_HOURS * 3_600_000) {
      console.warn(`[quotes] order confirmation for ${quote.number} waits: no tracking link yet`)
      continue
    }
    const message = quoteOrderConfirmationEmail(quote, { name, trackUrl }, { replyTo: rep.email })
    const queued = await queue([
      { kind: 'email', topic: 'quote.order_confirmation', dedupeKey: `quote:${quote.id}:order-confirmation:${orderId}`, subject: { table: 'quotes', id: quote.id }, payload: message },
    ])
    let sent = false
    if (!queued.queued) {
      // No outbox (its migration isn't applied): sent directly, once.
      const { sendEmail } = await import('@/lib/email/gmail')
      sent = await sendEmail(message).then(
        () => true,
        () => false,
      )
      if (!sent) continue
    } else {
      if (!queued.ids.length) continue // another caller queued it already
      sent = (await deliverDue({ ids: queued.ids })).sent > 0
    }
    queuedCount++
    await addQuoteEvent(quote.id, 'order_confirmation', `Order confirmation for ${name} ${sent ? 'emailed' : 'queued (it will be tried again)'} to ${quote.email}: tracking ${trackUrl ? 'link' : 'to follow'} and the warranty registration link`, {
      actor: 'Order confirmation',
      data: { shopify_order_id: orderId, name, to: quote.email, sent, tracking: Boolean(trackUrl) },
    })
  }
  return queuedCount
}

/** The order's number (#1234) from the store copy, if it's there yet. */
async function orderName(shopifyOrderId: string): Promise<string | null> {
  const { data } = await createAdminClient().from('shopify_orders').select('name').eq('shopify_id', shopifyOrderId).maybeSingle()
  return data?.name ? String(data.name) : null
}

/** The order's number from the quote's 'ordered' line (the app wrote it when it found the draft paid). */
function orderNameFromEvents(rows: { quote_id: string; kind: string; data: Record<string, unknown> | null }[], quote: Pick<QuoteRow, 'id' | 'shopify_order_id'>): string | null {
  const hit = rows.find((e) => e.quote_id === quote.id && e.kind === 'ordered' && e.data?.shopify_order_id === quote.shopify_order_id && typeof e.data?.name === 'string')
  return hit ? String(hit.data!.name) : null
}

let lastSweep = 0
/** Confirms recently paid quotes after this response, at most once a minute per server (for pages staff open). */
export function confirmOrdersSoon(): void {
  const now = Date.now()
  if (now - lastSweep < 60_000) return
  lastSweep = now
  try {
    after(() => confirmQuoteOrders().then(() => undefined))
  } catch (err) {
    // Outside a request (a script or a test): nothing to run after.
    lastSweep = 0
    console.error('[quotes] confirmation sweep not scheduled', err)
  }
}
