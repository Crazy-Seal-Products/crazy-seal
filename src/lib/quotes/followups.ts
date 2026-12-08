import { createAdminClient } from '@/lib/supabase/admin'
import { deliverDue, queue, type Queued } from '@/lib/outbox'
import type { EmailMessage } from '@/lib/email/gmail'
import { getPricingSettings } from '@/lib/pricing/settings'
import { discountLabel, usd } from '@/lib/pricing/types'
import { closeEndedCheckouts } from './checkout'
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
 * Contractor quotes get no reminder or re-offer: contractors work their own pipeline and
 * refresh their quotes in the portal. Nor does a staff quote that was saved without being sent
 * (unsentStaffQuotes): the customer hasn't heard of it. Each quote is claimed (its timestamp
 * set where still empty) before anything is sent, so two runs at once can't
 * both email it. The email itself goes through the outbox (src/lib/outbox)
 * under a key made of the quote and its revision: if Gmail is down it is
 * tried again later instead of being lost with the claim already spent, and
 * a retry sends the same offer, never a newer one.
 *
 *   expired invoices: with close_expired_checkouts on (Admin → Pricing →
 *     Rules; off by default), first, a quote of any kind whose offer has
 *     ended has its checkout closed (closeEndedCheckouts): its Shopify draft
 *     deleted and the quote back to open, so the invoice already sent can't
 *     be paid at the old price. A draft that turns out to be paid makes the
 *     quote ordered. Pages and quote links also do this as they're used.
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

/**
 * Staff quotes the customer was never sent (the staff builder's "Save without sending"): no 'sent'
 * line, nor the older "Quote link emailed to" note or Email the link again. They get no reminder
 * or re-offer, so a quote a rep only priced never reaches the customer by itself.
 */
async function unsentStaffQuotes(rows: { id: unknown; source?: unknown }[]): Promise<Set<string>> {
  const ids = rows.filter((r) => r.source === 'admin').map((r) => String(r.id))
  if (!ids.length) return new Set()
  const db = createAdminClient()
  const [sends, notes] = await Promise.all([
    db.from('quote_events').select('quote_id, kind, data').in('quote_id', ids).in('kind', ['sent', 'reminder']),
    db.from('quote_events').select('quote_id').in('quote_id', ids).eq('kind', 'note').ilike('summary', 'Quote link emailed to %'),
  ])
  if (sends.error || notes.error) {
    // Can't tell: treat them all as unsent (skipping a reminder beats emailing a quote nobody sent).
    console.error('[quote followups] send history unreadable; staff quotes skipped this run', sends.error?.message ?? notes.error?.message)
    return new Set(ids)
  }
  const sent = new Set([
    ...((sends.data ?? []) as { quote_id: string; kind: string; data: { manual?: boolean } | null }[]).filter((e) => e.kind === 'sent' || e.data?.manual === true).map((e) => e.quote_id),
    ...((notes.data ?? []) as { quote_id: string }[]).map((e) => e.quote_id),
  ])
  return new Set(ids.filter((id) => !sent.has(id)))
}

/**
 * Up to `limit` quotes from `query` (oldest offer first) that may get a follow-up, reading past the
 * staff quotes nobody sent (unsentStaffQuotes) a page at a time, so however many of those wait in
 * the window they never crowd out the quotes behind them. `skipped`: the unsent ones passed over.
 * The query orders by expires_at then id, so pages neither skip nor repeat a row.
 */
type FollowupRow = Record<string, unknown> & { id: unknown; source?: unknown }
type Ranged = { range: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }> }

async function eligibleFollowups(query: () => Ranged, limit: number): Promise<{ rows: FollowupRow[]; skipped: number }> {
  // 100 ids keep the history lookup's address well under request-line limits.
  const PAGE = 100
  const rows: FollowupRow[] = []
  let skipped = 0
  for (let from = 0; from < PAGE * 20 && rows.length < limit; from += PAGE) {
    const { data, error } = await query().range(from, from + PAGE - 1)
    if (error) throw new Error(`quotes: ${error.message}`)
    const page = (data ?? []) as FollowupRow[]
    const unsent = await unsentStaffQuotes(page)
    for (const row of page) {
      if (unsent.has(String(row.id))) skipped++
      else if (rows.length < limit) rows.push(row)
    }
    if (page.length < PAGE) break
  }
  return { rows, skipped }
}

export async function runQuoteFollowups(now = Date.now()): Promise<FollowupRun> {
  const db = createAdminClient()
  const settings = await getPricingSettings()
  const nowIso = new Date(now).toISOString()
  const run: FollowupRun = { reminders: 0, offers: 0, skipped: 0, closed: 0 }

  // With close_expired_checkouts on: ended offers' checkouts, including any Shopify couldn't close
  // on an earlier run (closeEndedCheckouts in ./checkout).
  if (settings.close_expired_checkouts) {
    try {
      run.closed = await closeEndedCheckouts(now, 200)
    } catch (err) {
      console.error('[quote followups] closing ended checkouts failed', err)
    }
  }

  if (settings.reminder_hours > 0) {
    const { rows: due, skipped } = await eligibleFollowups(
      () =>
        db
          .from('quotes')
          .select('*')
          .eq('audience', 'public')
          .eq('status', 'open')
          .is('reminder_sent_at', null)
          .is('handoff', null)
          .gt('expires_at', nowIso)
          .lte('expires_at', new Date(now + settings.reminder_hours * HOUR).toISOString())
          .order('expires_at')
          .order('id'),
      100,
    )
    run.skipped += skipped

    for (const row of due) {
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

  const { rows: expired, skipped: skippedExpired } = await eligibleFollowups(
    () =>
      db
        .from('quotes')
        .select('*')
        .eq('audience', 'public')
        .eq('status', 'open')
        .is('handoff', null)
        .is('reoffered_at', null)
        .lte('expires_at', nowIso)
        .gt('expires_at', new Date(now - REOFFER_WINDOW_DAYS * 24 * HOUR).toISOString())
        .order('expires_at')
        .order('id'),
    50,
  )
  run.skipped += skippedExpired

  for (const row of expired) {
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
