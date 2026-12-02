import { overLimit } from '@/lib/security/rate-limit'
import { createAdminClient } from '@/lib/supabase/admin'
import { toQuote } from './data'
import { emailStaff } from './emails'
import { addQuoteEvent } from './events'
import { isActive, type QuoteRow } from './types'

/**
 * Handing a quote to Crazy Seal staff on request. The rules that send a
 * quote to staff on their own (freight, terms, missing details, a material
 * the store couldn't price) are decideHandoff in src/lib/pricing/engine.ts;
 * a failed checkout is in ./checkout.ts. Here:
 *   specialist: the buyer pressed "Talk to a specialist". The quote is marked
 *     for staff (keeping its handoff reason, or 'incomplete' when it had none).
 *   terms_order: a contractor on payment terms asked to order. Crazy Seal
 *     invoices them, so staff build the order.
 * Staff get one email per request (repeats within 30 minutes are only logged):
 * the email is claimed with one atomic count in the database, so two clicks
 * at once send one email, not two.
 *
 * Returns `queued: false`, having done nothing, for a quote that is no longer
 * open or at checkout. Callers must not tell the buyer it was sent then.
 */

export type HandoffRequest = 'specialist' | 'terms_order'

const SUMMARY: Record<HandoffRequest, string> = {
  specialist: 'Asked to talk to a roofing specialist',
  terms_order: 'Asked to order on payment terms: invoice them',
}

export async function requestHandoff(quote: QuoteRow, kind: HandoffRequest, opts: { actor: string; message?: string | null }): Promise<{ quote: QuoteRow; queued: boolean }> {
  if (!isActive(quote)) return { quote, queued: false }
  const db = createAdminClient()
  // The first request in each half hour gets the email; the count is one statement, so it is a
  // claim two requests can't both win.
  const repeat = await overLimit('quote-handoff-email', `${quote.id}:${kind}`, { max: 1, windowSeconds: 30 * 60 })

  let next = quote
  if (!quote.handoff) {
    const { data } = await db.from('quotes').update({ handoff: 'incomplete', updated_at: new Date().toISOString() }).eq('id', quote.id).is('handoff', null).select('*').maybeSingle()
    if (data) next = toQuote(data as Record<string, unknown>)
  }
  const message = opts.message?.trim().slice(0, 2000) || null
  await addQuoteEvent(quote.id, 'handoff', message ? `${SUMMARY[kind]}: “${message}”` : SUMMARY[kind], { actor: opts.actor, data: { request: kind } })
  if (!repeat) await emailStaff(next, kind === 'specialist' ? 'A buyer wants to talk to a specialist' : 'Order on terms: invoice this contractor', message ?? undefined)
  return { quote: next, queued: true }
}
