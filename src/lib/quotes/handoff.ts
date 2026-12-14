import { overLimit } from '@/lib/security/rate-limit'
import { createAdminClient } from '@/lib/supabase/admin'
import { deliverDue, toRow } from '@/lib/outbox'
import { toQuote } from './data'
import { emailStaff, quoteStaffEmail } from './emails'
import { addQuoteEvent } from './events'
import { isActive, type QuoteRow } from './types'
import { DEMO_REFUSAL, demoCompanyRefusal, isDemoEmail } from '@/lib/contractor/demo'

/**
 * Handing a quote to Crazy Seal staff on request. The rules that send a
 * quote to staff on their own (freight, terms, missing details, a material
 * the store couldn't price) are decideHandoff in src/lib/pricing/engine.ts;
 * a failed checkout is in ./checkout.ts. Here:
 *   specialist: the buyer pressed "Talk to a specialist". The quote's handoff
 *     becomes 'specialist', which only staff clear (their reprice, or
 *     checkout they open): filling in details or the buyer's own refresh
 *     keeps it with staff.
 *   terms_order: a contractor on payment terms asked to order. Crazy Seal
 *     invoices them, so staff build the order (handoff 'terms' when it had
 *     none).
 * Staff get one email per request (repeats in the same half hour are only
 * logged): the email is queued in the outbox, in the same transaction as the
 * request, under a key made of the quote, the request and the half hour, so
 * two clicks at once queue one email, and a Gmail failure is retried instead
 * of lost.
 *
 * Returns `queued: false`, having done nothing, for a quote that is no longer
 * open or at checkout. Callers must not tell the buyer it was sent then.
 */

export type HandoffRequest = 'specialist' | 'terms_order'

const HALF_HOUR_MS = 30 * 60_000

const SUMMARY: Record<HandoffRequest, string> = {
  specialist: 'Asked to talk to a roofing specialist',
  terms_order: 'Asked to order on payment terms: invoice them',
}

export async function requestHandoff(quote: QuoteRow, kind: HandoffRequest, opts: { actor: string; message?: string | null }): Promise<{ quote: QuoteRow; queued: boolean }> {
  if (!isActive(quote)) return { quote, queued: false }
  // A View as demo's quote (src/lib/contractor/demo.ts) asks no one at Crazy Seal for anything. Only a
  // company known to be a demo (its callers check the viewer first): a failed lookup never stops a real one.
  if (isDemoEmail(quote.email) || (await demoCompanyRefusal(quote.contractor_id)) === DEMO_REFUSAL) return { quote, queued: false }
  const db = createAdminClient()
  const message = opts.message?.trim().slice(0, 2000) || null
  const headline = kind === 'specialist' ? 'A buyer wants to talk to a specialist' : 'Order on terms: invoice this contractor'
  const summary = message ? `${SUMMARY[kind]}: “${message}”` : SUMMARY[kind]
  const bucket = Math.floor(Date.now() / HALF_HOUR_MS)

  // The request, the quote marked for staff and the staff email, in one transaction (quote_handoff,
  // 043; 049 marks a specialist request 'specialist' and an order on terms 'terms'): a request on
  // record always has its email on the way. The email is the same one in the same half hour, so
  // repeats are only recorded.
  const marked = kind === 'specialist' ? 'specialist' : (quote.handoff ?? 'terms')
  const email = await quoteStaffEmail({ ...quote, handoff: marked }, headline, message ?? undefined)
  const job = toRow({ kind: 'email', topic: 'quote.staff', dedupeKey: `quote:${quote.id}:staff:${kind}:${bucket}`, subject: { table: 'quotes', id: quote.id }, payload: email })
  const { data, error } = await db.rpc('quote_handoff', { p_quote: quote.id, p_event: { actor: opts.actor, summary, data: { request: kind } }, p_jobs: [job] })
  if (!error) {
    const answer = data as { quote: Record<string, unknown>; outbox_ids: string[] } | null
    if (!answer) return { quote, queued: false }
    if (answer.outbox_ids?.length) await deliverDue({ ids: answer.outbox_ids })
    return { quote: toQuote(answer.quote), queued: true }
  }
  if (!['PGRST202', '42883'].includes(error.code ?? '')) throw new Error(`quote_handoff: ${error.message}`)

  // Before migration 043: the same steps one after another, as before.
  let next = quote
  if (kind === 'specialist' ? quote.handoff !== 'specialist' : !quote.handoff) {
    let update = db
      .from('quotes')
      .update({ handoff: kind === 'specialist' ? 'specialist' : 'terms', updated_at: new Date().toISOString() })
      .eq('id', quote.id)
      .in('status', ['open', 'checkout'])
    update = kind === 'specialist' ? update : update.is('handoff', null)
    const { data: marked } = await update.select('*').maybeSingle()
    if (marked) next = toQuote(marked as Record<string, unknown>)
  }
  await addQuoteEvent(quote.id, 'handoff', summary, { actor: opts.actor, data: { request: kind } })
  await emailStaff(next, headline, message ?? undefined, {
    key: `${kind}:${bucket}`,
    // Without the outbox: the first request in 30 minutes, counted in one statement, gets the email.
    withoutOutbox: async () => !(await overLimit('quote-handoff-email', `${quote.id}:${kind}`, { max: 1, windowSeconds: 30 * 60 })),
  })
  return { quote: next, queued: true }
}
