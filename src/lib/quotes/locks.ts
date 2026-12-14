// When a contractor may change or delete a quote from the portal (Edit quote,
// Delete quote). Plain module: the pages use it to show the buttons, and
// portal-actions.ts to refuse. No Crazy Seal phone or email in the portal (the user, 2026-12-14):
// a change goes through Crazy Curtis, who sends it to the Crazy Seal team.

import type { QuoteEventRow, QuoteRow } from './types'

/** A contractor on payment terms already asked Crazy Seal to invoice this quote (requestHandoff('terms_order')). */
export function termsOrderRequested(events: Pick<QuoteEventRow, 'kind' | 'data'>[]): boolean {
  return events.some((e) => e.kind === 'handoff' && (e.data as { request?: string } | null)?.request === 'terms_order')
}

/** Why the quote's answers (roof, ship-to, notes, project) can't be changed, or null when they can. */
export function editLock(q: Pick<QuoteRow, 'status'>, termsOrdered: boolean): string | null {
  if (q.status === 'ordered') return 'This quote is ordered, so it can’t be changed.'
  if (q.status === 'lost' || q.status === 'cancelled') return 'This quote is closed. Make a new quote instead.'
  if (termsOrdered) return 'You’ve asked Crazy Seal to invoice this order, so it can’t be changed here. To change it, ask Crazy Curtis to send the change to the Crazy Seal team.'
  return null
}

/** Why the quote can't be deleted, or null when it can. */
export function deleteLock(q: Pick<QuoteRow, 'status' | 'shopify_order_id'>, termsOrdered: boolean): string | null {
  if (q.status === 'ordered' || q.shopify_order_id) return 'An ordered quote stays on record with its order, so it can’t be deleted.'
  if ((q.status === 'open' || q.status === 'checkout') && termsOrdered) return 'You’ve asked Crazy Seal to invoice this order. To cancel it, ask Crazy Curtis to send that to the Crazy Seal team.'
  return null
}
