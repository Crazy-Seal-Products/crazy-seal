import { createCheckout, checkoutBlocker } from './checkout'
import { getQuote } from './data'
import { emailQuoteSent, quoteRep, type SentHow } from './emails'
import { addQuoteEvent } from './events'
import { usd } from '@/lib/pricing/types'
import { isActive, type QuoteRow } from './types'

/**
 * Sending a quote to the buyer, the sales rep's "Send" (Admin > Quotes > New
 * quote, and Send / Resend on the quote's page). Server only; the callers
 * check the admin first.
 *
 *   1. The pay link: the quote's checkout (a Shopify draft order at its
 *      prices, createCheckout as staff), reused when the current revision
 *      already has one. None is opened for a contractor on payment terms
 *      (Crazy Seal invoices them), a buyer who asked for a specialist (a rep
 *      talks to them first), or while checkoutBlocker says it can't be paid
 *      yet (the offer ended, details missing, freight not priced); the email
 *      then says how they'll order instead.
 *   2. The email (quoteSentEmail): the 72-hour price lock, the materials and
 *      the pay link, sent now so the rep sees at once whether it went.
 *   3. A 'sent' line in the quote's history: who it went to, when, and with
 *      or without a pay link. The quote page's Sent card reads it.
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

/** Why no pay link goes out with this quote, or null when one can. */
export function noPayLinkReason(q: QuoteRow, now = Date.now()): string | null {
  if (q.handoff === 'terms') return 'They’re on payment terms, so Crazy Seal invoices them. No pay link is sent.'
  if (q.handoff === 'specialist') return 'They asked a sales rep to call them, so no pay link is sent until you’ve talked.'
  const blocked = checkoutBlocker(q, { staff: true }, now)
  if (!blocked) return null
  if (q.shipping === 'freight' && q.shipping_total == null) return 'It ships freight: add the freight amount (Staff price) to send a pay link.'
  if (q.missing.length) return `A pay link needs the ${q.missing.map((m) => (m === 'phone' ? 'phone number' : 'ship-to address')).join(' and ')} first.`
  return blocked
}

export async function sendQuoteToBuyer(input: QuoteRow, opts: { actor: string }): Promise<SendOutcome> {
  let quote = input
  let payUrl: string | null = null
  let noPayLink = isActive(quote) ? noPayLinkReason(quote) : `This quote is ${quote.status}.`
  if (!noPayLink) {
    const checkout = await createCheckout(quote, { actor: opts.actor, staff: true })
    if (checkout.ok) payUrl = checkout.url
    else noPayLink = checkout.handedOff ? `Shopify couldn’t make the pay link (${checkout.error.replace(/^Shopify refused the draft order: /, '')}). Try Resend in a minute.` : checkout.error
    quote = (await getQuote(quote.id)) ?? quote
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
  const message = emailed
    ? `Sent to ${quote.email}${payUrl ? ' with a pay link' : ''}.`
    : `The email to ${quote.email} didn’t send. ${payUrl ? 'The pay link is ready: copy it and text it, or try Resend.' : 'Try Resend.'}`
  return { ok: emailed, quote, emailed, payUrl, how, noPayLink, message }
}
