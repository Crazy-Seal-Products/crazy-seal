import { after } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { deliverDue, queue } from '@/lib/outbox'
import { toQuote } from './data'
import { quoteOrderConfirmationEmail, quoteRep } from './emails'
import { addQuoteEvent } from './events'
import { orderLinks } from './order-links'
import type { QuoteRow } from './types'

/**
 * The order confirmation for a quote a sales rep sent (the phone-call flow):
 * once the buyer pays and the quote turns ordered (link_quote_order, or the
 * app finding its draft paid), the buyer gets one email with the order
 * number, the links to follow the order and its tracking (orderLinks: our
 * order page, and Shopify's order status page as a second link), the notice
 * that it may come in more than one box, and the warranty registration link.
 * Shopify still sends its own receipt.
 *
 * Only quotes staff handled in the phone-call flow (staffHandled: sent, made
 * in the staff builder, its pay link handed to staff, or taken by a rep)
 * and ordered in the last CONFIRM_WINDOW_DAYS through their own checkout
 * get one, so quotes ordered before this existed, contractors' own portal
 * orders, orders linked by hand and a Shopify history backfill never email
 * anyone. Each order is confirmed once: the email is queued in the outbox
 * under a key made of the quote and its order (a second caller's copy is the
 * same email), and an 'order_confirmation' line marks it done.
 *
 * Called from the Shopify order webhook (right after the order is copied),
 * the Shopify catch-up job (when webhooks don't arrive), and the staff quote
 * pages (confirmOrdersSoon), so a missed webhook delays it, never loses it.
 */

export const CONFIRM_WINDOW_DAYS = 7
/** How long a confirmation waits for Shopify's order status page before it goes without it. */
export const TRACKING_WAIT_HOURS = 24
/**
 * A line that says staff took the quote to the customer in the phone-call flow: they emailed it
 * ('sent'); made it in the staff builder ('created' with flow 'staff_builder'); opened its checkout
 * and so hold its pay link ('checkout' with staff: Send, Create checkout); took a website quote
 * (a 'note' with taken); were handed the open pay link by Create checkout (pay_link_to_staff); or a
 * send's email failed with the pay link ready for the rep to text (send_failed with pay_link). Only
 * code from 2026-12-08 on writes these, so quotes ordered before it never get a confirmation.
 */
type EventLite = { quote_id: string; kind: string; data: Record<string, unknown> | null }
function staffHandled(e: EventLite): boolean {
  const d = e.data ?? {}
  if (e.kind === 'sent') return true
  if (e.kind === 'created') return d.flow === 'staff_builder'
  if (e.kind === 'checkout') return d.staff === true
  return e.kind === 'note' && (d.taken === true || d.pay_link_to_staff === true || (d.send_failed === true && d.pay_link === true))
}

/** An order staff linked to the quote by hand (Link order): it came some other way, so no confirmation. */
function linkedByHand(rows: EventLite[], quote: Pick<QuoteRow, 'id' | 'shopify_order_id'>): boolean {
  return rows.some((e) => e.quote_id === quote.id && e.kind === 'ordered' && e.data?.shopify_order_id === quote.shopify_order_id && e.data?.manual === true)
}

const HISTORY_KINDS = ['sent', 'order_confirmation', 'ordered', 'created', 'note', 'checkout']
/** Ten quotes a read, so a quote's long history can't push another's lines past PostgREST's row cap. */
async function historyOf(ids: string[]): Promise<EventLite[]> {
  const db = createAdminClient()
  const chunks: string[][] = []
  for (let i = 0; i < ids.length; i += 10) chunks.push(ids.slice(i, i + 10))
  const reads = await Promise.all(chunks.map((chunk) => db.from('quote_events').select('quote_id, kind, data').in('quote_id', chunk).in('kind', HISTORY_KINDS)))
  const failed = reads.find((r) => r.error)
  if (failed?.error) throw new Error(`quote_events: ${failed.error.message}`)
  return reads.flatMap((r) => (r.data ?? []) as EventLite[])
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

  const rows = await historyOf(quotes.map((x) => x.id))
  const due = quotes
    .filter((x) => rows.some((e) => e.quote_id === x.id && staffHandled(e)))
    .filter((x) => !linkedByHand(rows, x))
    .filter((x) => !rows.some((e) => e.quote_id === x.id && e.kind === 'order_confirmation' && e.data?.shopify_order_id === x.shopify_order_id))
    .slice(0, limit)

  let queuedCount = 0
  for (const quote of due) {
    const orderId = quote.shopify_order_id!
    const name = (await orderName(orderId)) ?? orderNameFromEvents(rows, quote) ?? 'your order'
    const [links, rep] = await Promise.all([orderLinks({ shopifyOrderId: orderId }), quoteRep(quote.rep_id)])
    // No Shopify order status page this time (Shopify didn't answer): left for the next run, which
    // comes with the next webhook, staff page or Shopify catch-up, for up to TRACKING_WAIT_HOURS, so
    // the email carries both links. After that it goes with our order page alone, or, when no link
    // can be made at all, without one ("we'll email your tracking numbers").
    if (!links.shopify && quote.ordered_at && now - Date.parse(quote.ordered_at) < TRACKING_WAIT_HOURS * 3_600_000) {
      console.warn(`[quotes] order confirmation for ${quote.number} waits: no Shopify order status page yet`)
      continue
    }
    // Our order page leads; Shopify's is the second link (or the only one, when ours can't be signed).
    const trackUrl = links.page ?? links.shopify
    const shopifyUrl = links.page ? links.shopify : null
    const message = quoteOrderConfirmationEmail(quote, { name, trackUrl, shopifyUrl }, { replyTo: rep.email })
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
    const tracking = trackUrl ? (shopifyUrl ? 'tracking links (our order page and Shopify’s)' : 'tracking link') : 'tracking to follow'
    await addQuoteEvent(quote.id, 'order_confirmation', `Order confirmation for ${name} ${sent ? 'emailed' : 'queued (it will be tried again)'} to ${quote.email}: ${tracking} and the warranty registration link`, {
      actor: 'Order confirmation',
      data: { shopify_order_id: orderId, name, to: quote.email, sent, tracking: Boolean(trackUrl), order_page: Boolean(links.page), shopify_status_page: Boolean(links.shopify) },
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
function orderNameFromEvents(rows: EventLite[], quote: Pick<QuoteRow, 'id' | 'shopify_order_id'>): string | null {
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
