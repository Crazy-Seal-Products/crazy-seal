import { createAdminClient } from '@/lib/supabase/admin'
import { deliverDue, queue, type Queued } from '@/lib/outbox'
import type { EmailMessage } from '@/lib/email/gmail'
import { getPricingSettings } from '@/lib/pricing/settings'
import { discountLabel, usd } from '@/lib/pricing/types'
import { discardDraft, NO_DRAFT } from './checkout'
import { QuoteError, repriceQuote } from './create'
import { toQuote } from './data'
import { quoteReminderEmail, quoteReofferEmail } from './emails'
import { addQuoteEvent } from './events'
import type { QuoteRow } from './types'

/**
 * Follow-ups for public builder quotes nobody has checked out (daily cron,
 * /api/cron/quote-followups/). Every quote's price is a live offer of
 * pricing_settings.offer_hours (72); then:
 *
 *   reminder: an open quote, not handed to staff, whose offer ends within
 *     reminder_hours (24) and hasn't yet, gets one reminder email
 *     (reminder_sent_at). The cron runs daily, so with reminder_hours under
 *     24 some offers end before a run sees them.
 *   re-offer: with auto_reoffer on, an open quote whose offer ended (within
 *     the last REOFFER_WINDOW_DAYS, so switching it on doesn't mail old
 *     quotes) is refreshed at today's prices, costs and discounts (a new
 *     revision and a new offer_hours window) and emailed to the buyer once
 *     (reoffered_at). After that the buyer can still refresh it themselves.
 *
 * Contractor quotes get neither: contractors work their own pipeline and
 * refresh their quotes in the portal. Each quote is claimed (its timestamp
 * set where still empty) before anything is sent, so two runs at once can't
 * both email it. The email itself goes through the outbox (src/lib/outbox)
 * under a key made of the quote and its revision: if Gmail is down it is
 * tried again later instead of being lost with the claim already spent, and
 * a retry sends the same offer, never a newer one.
 *
 *   expired invoices: with close_expired_checkouts on (Admin → Pricing →
 *     Rules; off by default), a quote of any kind that is at checkout, unpaid,
 *     and whose offer has ended goes back to open and its Shopify draft is
 *     deleted, so the invoice already sent can't be paid at the old price.
 *     A draft that turns out to be paid is kept (discardDraft checks first).
 */

const HOUR = 3_600_000
export const REOFFER_WINDOW_DAYS = 7

export interface FollowupRun {
  reminders: number
  offers: number
  skipped: number
  /** Expired, unpaid invoices closed (only with close_expired_checkouts on). */
  closed: number
}

/** Queues one follow-up email and tries it now. True when it went; false when it is waiting to be retried. */
async function sendFollowup(quote: QuoteRow, topic: 'quote.reminder' | 'quote.reoffer', message: EmailMessage, queuedFirst?: Queued): Promise<boolean> {
  const queued = queuedFirst ?? (await queueFollowup(quote, topic, message))
  if (!queued.queued) {
    // No outbox (the migration isn't applied): send it directly, once, as before.
    const { sendEmail } = await import('@/lib/email/gmail')
    return sendEmail(message).then(() => true, () => false)
  }
  if (!queued.ids.length) return true // already queued for this revision by an earlier run
  return (await deliverDue({ ids: queued.ids })).sent > 0
}

function queueFollowup(quote: QuoteRow, topic: 'quote.reminder' | 'quote.reoffer', message: EmailMessage): Promise<Queued> {
  return queue([{ kind: 'email', topic, dedupeKey: `quote:${quote.id}:${topic}:${quote.revision}`, subject: { table: 'quotes', id: quote.id }, payload: message }])
}

export async function runQuoteFollowups(now = Date.now()): Promise<FollowupRun> {
  const db = createAdminClient()
  const settings = await getPricingSettings()
  const nowIso = new Date(now).toISOString()
  const run: FollowupRun = { reminders: 0, offers: 0, skipped: 0, closed: 0 }

  if (settings.close_expired_checkouts) run.closed = await closeExpiredCheckouts(nowIso)

  if (settings.reminder_hours > 0) {
    const { data: due, error } = await db
      .from('quotes')
      .select('*')
      .eq('audience', 'public')
      .eq('status', 'open')
      .is('reminder_sent_at', null)
      .is('handoff', null)
      .gt('expires_at', nowIso)
      .lte('expires_at', new Date(now + settings.reminder_hours * HOUR).toISOString())
      .order('expires_at')
      .limit(100)
    if (error) throw new Error(`quotes: ${error.message}`)

    for (const row of due ?? []) {
      // Queued before the quote is marked, so a run stopped in between can't leave it marked with
      // no email on its way. The key (the quote and its revision) makes a second run's copy the
      // same email; only the run that marks the quote sends it now.
      const read = toQuote(row as Record<string, unknown>)
      const message = quoteReminderEmail(read)
      const queued = await queueFollowup(read, 'quote.reminder', message)
      const { data: claimed } = await db.from('quotes').update({ reminder_sent_at: nowIso }).eq('id', row.id).is('reminder_sent_at', null).select('*').maybeSingle()
      if (!claimed) continue
      const quote = toQuote(claimed as Record<string, unknown>)
      const sent = await sendFollowup(quote, 'quote.reminder', message, queued)
      await addQuoteEvent(quote.id, 'reminder', sent ? `Reminder emailed to ${quote.email}: the offer ends soon` : `Reminder to ${quote.email} didn’t send; it will be tried again`, { actor: 'Follow-up', data: { sent } })
      if (sent) run.reminders++
    }
  }

  if (!settings.auto_reoffer) return run

  const { data: expired, error: expiredError } = await db
    .from('quotes')
    .select('*')
    .eq('audience', 'public')
    .eq('status', 'open')
    .is('handoff', null)
    .is('reoffered_at', null)
    .lte('expires_at', nowIso)
    .gt('expires_at', new Date(now - REOFFER_WINDOW_DAYS * 24 * HOUR).toISOString())
    .order('expires_at')
    .limit(50)
  if (expiredError) throw new Error(`quotes: ${expiredError.message}`)

  for (const row of expired ?? []) {
    const { data: claimed } = await db.from('quotes').update({ reoffered_at: nowIso }).eq('id', row.id).is('reoffered_at', null).select('*').maybeSingle()
    if (!claimed) continue
    const quote = toQuote(claimed as Record<string, unknown>)
    try {
      const offered = await repriceQuote(quote, { actor: 'Follow-up', reason: 'The offer ended; refreshed at today’s prices and offered again.' })
      const sent = await sendFollowup(offered, 'quote.reoffer', quoteReofferEmail(offered, settings.offer_hours))
      const discount = offered.discount_pct > 0 ? discountLabel(offered.tier_name, offered.discount_pct) : 'full price'
      await addQuoteEvent(offered.id, 'offer', `Offered again for ${settings.offer_hours} hours at ${usd(offered.total)} (${discount})${sent ? `, emailed to ${offered.email}` : ' (the email didn’t send; it will be tried again)'}`, {
        actor: 'Follow-up',
        data: { pct: offered.discount_pct, hours: settings.offer_hours, total: offered.total, previous_total: quote.total, sent },
      })
      if (sent) run.offers++
    } catch (err) {
      const message = err instanceof QuoteError ? err.message : String(err)
      console.error(`[quote followups] re-offer on ${quote.number} failed`, err)
      await addQuoteEvent(quote.id, 'offer', `Couldn’t offer it again: ${message}`, { actor: 'Follow-up' })
      run.skipped++
    }
  }
  return run
}

/**
 * Closes the checkout of every quote whose offer has ended and whose invoice
 * hasn't been paid: its Shopify draft is deleted, then the quote goes back to
 * open (the buyer refreshes the price to order). The draft is deleted first,
 * so if Shopify can't delete it the quote keeps it and the next run tries
 * again; a draft that turns out to be paid is kept, for its order to close
 * the quote. The update that clears the draft columns checks the draft is
 * still the one deleted, so two runs can't both close it, and a quote whose
 * order arrived in the meantime (the trigger sets it ordered) no longer
 * matches. Returns how many were closed.
 */
async function closeExpiredCheckouts(nowIso: string): Promise<number> {
  const db = createAdminClient()
  const { data, error } = await db
    .from('quotes')
    .select('*')
    .eq('status', 'checkout')
    .is('shopify_order_id', null)
    .not('shopify_draft_order_id', 'is', null)
    .lte('expires_at', nowIso)
    .order('expires_at')
    .limit(50)
  if (error) throw new Error(`quotes: ${error.message}`)
  let closed = 0
  for (const row of data ?? []) {
    const quote = toQuote(row as Record<string, unknown>)
    const outcome = await discardDraft(quote, { actor: 'Follow-up', reason: 'the offer ended before the invoice was paid', kept: true })
    if (outcome === 'failed' || outcome === 'paid') continue
    const { data: claimed } = await db
      .from('quotes')
      .update({ ...NO_DRAFT, status: 'open', updated_at: new Date().toISOString() })
      .eq('id', quote.id)
      .eq('status', 'checkout')
      .is('shopify_order_id', null)
      .eq('shopify_draft_order_id', quote.shopify_draft_order_id!)
      .select('id')
    if (!claimed?.length) continue
    closed++
  }
  return closed
}
