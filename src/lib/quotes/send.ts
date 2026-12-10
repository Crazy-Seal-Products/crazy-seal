import { createAdminClient } from '@/lib/supabase/admin'
import { addDraftTags, createCheckout, checkoutBlocker, staffOrderTags } from './checkout'
import { getQuote, toQuote } from './data'
import { emailQuoteSent, quoteRep, type SentHow } from './emails'
import { addQuoteEvent } from './events'
import { usd } from '@/lib/pricing/types'
import { isActive, isExpired, type QuoteRow } from './types'

/**
 * Sending a quote to the buyer, the sales rep's "Send" (Admin > Quotes > New
 * quote, and Send / Resend on the quote's page). Server only; the callers
 * check the admin first.
 *
 * Nothing is sent for a closed quote or one whose price lock has ended
 * (cantSend): the email would promise a price that has run out, so staff
 * reprice it first (Reprice and send on the quote's page does both).
 *
 *   1. The pay link: the quote's checkout (a Shopify draft order at its
 *      prices, createCheckout as staff), reused when the current revision
 *      already has one. None is opened for a contractor on payment terms
 *      (Crazy Seal invoices them), a buyer who asked for a specialist (a rep
 *      talks to them first), a kit the store couldn't price all of, or while
 *      checkoutBlocker says it can't be paid yet (the offer ended, details
 *      missing, freight not priced); the email then says how they'll order
 *      instead.
 *   2. The email (quoteSentEmail): the 72-hour price lock, the materials and
 *      the pay link, sent now so the rep sees at once whether it went.
 *   3. A 'sent' line in the quote's history: who it went to, when, and with
 *      or without a pay link. The quote page's Sent card reads it. When the
 *      email fails but a pay link was made, a note says the rep has it to text.
 */

export interface SendOutcome {
  ok: boolean
  /** The quote as it is after sending (at checkout when a pay link went). */
  quote: QuoteRow
  /** Whether the email went. */
  emailed: boolean
  /** The invoice link the email carried, if any. */
  payUrl: string | null
  how: SentHow
  /** Why there's no pay link, for the rep: null when there is one. */
  noPayLink: string | null
  message: string
}

/** Why no pay link goes out with this quote, or null when one can. `unpriced`: the store had no price for some of its materials. */
export function noPayLinkReason(q: QuoteRow, now = Date.now(), unpriced = false): string | null {
  if (q.handoff === 'terms') return 'They’re on payment terms, so Crazy Seal invoices them. No pay link is sent.'
  if (unpriced) return 'The store had no price for some of the materials, so no pay link is sent. Invoice them in Shopify instead.'
  if (q.handoff === 'specialist') return 'They asked a sales rep to call them, so no pay link is sent until you’ve talked.'
  const blocked = checkoutBlocker(q, { staff: true }, now)
  if (!blocked) return null
  if (q.shipping === 'freight' && q.shipping_total == null) return 'It ships freight: add the freight amount (Staff price) to send a pay link.'
  if (q.missing.length) return `A pay link needs the ${q.missing.map((m) => (m === 'phone' ? 'phone number' : 'ship-to address')).join(' and ')} first.`
  return blocked
}

/**
 * Whether the quote's current price left materials out (the store had nothing to price them with):
 * createQuote and repriceQuote write a 'handoff' line with `unavailable` right after their
 * 'created' or 'priced' line. A pay link for it would charge for an incomplete kit. (Its handoff,
 * no_access, is the same as a checkout Shopify refused, which staff should be able to retry.)
 */
async function leftMaterialsOut(quote: QuoteRow): Promise<boolean> {
  if (quote.handoff !== 'no_access') return false
  const { data } = await createAdminClient().from('quote_events').select('kind, data').eq('quote_id', quote.id).in('kind', ['created', 'priced', 'handoff']).order('at', { ascending: false }).limit(10)
  for (const e of (data ?? []) as { kind: string; data: { unavailable?: unknown } | null }[]) {
    if (e.kind !== 'handoff') return false
    if (Array.isArray(e.data?.unavailable) && e.data.unavailable.length) return true
  }
  return false
}

/** Why this quote can't be sent at all, or null: a closed or paid quote, or a price lock that has ended (the email would promise it). */
export function cantSend(q: Pick<QuoteRow, 'status' | 'expires_at'>, now = Date.now()): string | null {
  if (!isActive(q)) return `This quote is ${q.status}, so there’s nothing to send.`
  if (isExpired(q, now)) return 'Its 72-hour price lock has ended, so the email would promise a price that has run out. Reprice it first (Reprice and send).'
  return null
}

/**
 * A website quote no rep has yet, sent (or taken to checkout) by a rep: it becomes theirs
 * (quotes.rep_id), so it shows in their Quotes and Your day and its order counts for them
 * (staffOrderTags). Only while it has no rep; the price and the draft don't change, so updated_at is
 * left alone. `taggedDraft`: the buyer's open draft it tagged for the rep, if any.
 */
export async function takeForRep(quote: QuoteRow, repId: string | null | undefined, actor: string): Promise<{ quote: QuoteRow; taggedDraft: string | null }> {
  if (!repId || quote.rep_id || quote.audience !== 'public') return { quote, taggedDraft: null }
  const { data } = await createAdminClient().from('quotes').update({ rep_id: repId }).eq('id', quote.id).is('rep_id', null).select('*').maybeSingle()
  if (!data) return { quote: (await getQuote(quote.id)) ?? quote, taggedDraft: null }
  const taken = toQuote(data as Record<string, unknown>)
  // The buyer may have opened checkout already: the pay link this send reuses gets the rep's tags too.
  const tagged = taken.shopify_draft_order_id ? await addDraftTags(taken.shopify_draft_order_id, await staffOrderTags(taken)) : null
  await addQuoteEvent(quote.id, 'note', `${actor.replace(/ \(Crazy Seal\)$/, '')} took this quote${tagged === false ? ' (its open Shopify checkout couldn’t be tagged for them)' : ''}`, {
    actor,
    data: { rep_id: repId, taken: true, ...(tagged != null ? { draft_tagged: tagged } : {}) },
  })
  return { quote: taken, taggedDraft: tagged ? taken.shopify_draft_order_id : null }
}

/**
 * A website quote a rep took whose open draft was made without the rep's tags (a tagging that
 * failed, or the buyer's checkout opening while the rep took it): tagged when staff reuse it.
 * Shopify's tagsAdd skips tags the draft has. Staff-made quotes' drafts are made with their tags.
 */
export async function tagReusedDraft(quote: QuoteRow, alreadyTagged: string | null): Promise<void> {
  if (quote.source !== 'builder' || !quote.rep_id || !quote.shopify_draft_order_id || quote.shopify_draft_order_id === alreadyTagged) return
  const tags = await staffOrderTags(quote)
  if (tags.length) await addDraftTags(quote.shopify_draft_order_id, tags)
}

/** `repId`: the sender's sales rep, who takes a website quote no rep has yet (takeForRep). */
export async function sendQuoteToBuyer(input: QuoteRow, opts: { actor: string; repId?: string | null }): Promise<SendOutcome> {
  let quote = input
  const refused = cantSend(quote)
  if (refused) return { ok: false, quote, emailed: false, payUrl: null, how: 'rep', noPayLink: refused, message: refused }
  const take = await takeForRep(quote, opts.repId, opts.actor)
  quote = take.quote
  let payUrl: string | null = null
  let noPayLink = noPayLinkReason(quote, Date.now(), await leftMaterialsOut(quote))
  if (!noPayLink) {
    const checkout = await createCheckout(quote, { actor: opts.actor, staff: true })
    if (checkout.ok) payUrl = checkout.url
    else noPayLink = checkout.handedOff ? `Shopify couldn’t make the pay link (${checkout.error.replace(/^Shopify refused the draft order: /, '')}). Try Resend in a minute.` : checkout.error
    quote = (await getQuote(quote.id)) ?? quote
    if (checkout.ok && checkout.reused) await tagReusedDraft(quote, take.taggedDraft)
  }
  const how: SentHow = payUrl ? 'pay' : quote.handoff === 'terms' ? 'terms' : 'rep'
  const rep = await quoteRep(quote.rep_id)
  const emailed = await emailQuoteSent(quote, { payUrl, how, repName: rep.name, replyTo: rep.email })
  if (emailed) {
    const until = new Date(quote.expires_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York', timeZoneName: 'short' })
    await addQuoteEvent(quote.id, 'sent', `Emailed to ${quote.email}${payUrl ? ' with a pay link' : ', no pay link'}: revision ${quote.revision}, ${usd(quote.total)}, price locked until ${until}`, {
      actor: opts.actor,
      data: { to: quote.email, pay_link: Boolean(payUrl), revision: quote.revision, total: quote.total, expires_at: quote.expires_at, ...(noPayLink ? { no_pay_link: noPayLink } : {}) },
    })
  }
  else if (payUrl) {
    // The rep has the pay link to copy and text: noted, so its order is confirmed (confirmation.ts).
    await addQuoteEvent(quote.id, 'note', `The email to ${quote.email} didn’t send. The pay link is ready for the rep to copy and text.`, {
      actor: opts.actor,
      data: { send_failed: true, pay_link: true, revision: quote.revision },
    })
  }
  const message = emailed
    ? `Sent to ${quote.email}${payUrl ? ' with a pay link' : ''}.`
    : `The email to ${quote.email} didn’t send. ${payUrl ? 'The pay link is ready: copy it and text it, or try Resend.' : 'Try Resend.'}`
  return { ok: emailed, quote, emailed, payUrl, how, noPayLink, message }
}
