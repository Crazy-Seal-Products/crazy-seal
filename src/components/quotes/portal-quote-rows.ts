// Plain rows for the contractor portal's quote tables (no costs, no buyer
// details), built on the server and handed to PortalQuotesTable. Plain
// module: no 'use client', so server pages can call it.

import type { Help } from '@/components/contractor/InfoTip'
import { dateShort } from '@/lib/portal/admin/format'
import { OFFER_NAME, roofSummary } from '@/lib/pricing/engine'
import { isExpired, QUOTE_STATUS_LABEL, type QuoteRow, type QuoteStatus } from '@/lib/quotes/types'
import type { QuoteListRow } from './PortalQuoteParts'

export const QUOTE_PILL: Record<QuoteStatus, string> = { open: 'new', checkout: 'processing', ordered: 'won', lost: 'not_started', cancelled: 'draft' }

/** An open quote (or one at checkout) whose held price ran out. The admin and the buyer's page say "Offer ended". */
export const PRICE_EXPIRED_LABEL = 'Price expired'

/**
 * A quote's status pill in the portal (the quote lists, the quote's page, the
 * dashboard): its status, or "Price expired" once an open quote's price is no
 * longer held.
 */
export function quoteStatusPill(q: Pick<QuoteRow, 'status' | 'expires_at'>, now: number): { pill: string; label: string } {
  const stale = (q.status === 'open' || q.status === 'checkout') && isExpired(q, now)
  return stale ? { pill: 'not_started', label: PRICE_EXPIRED_LABEL } : { pill: QUOTE_PILL[q.status], label: QUOTE_STATUS_LABEL[q.status] ?? q.status }
}

/**
 * The name of the discount everyone gets, as the portal shows it: "Sale". The
 * pricing engine (and the admin and the buyer's page) call it "Live offer",
 * which a contractor would mix up with how long the price is held.
 */
export const PORTAL_OFFER_NAME = 'Sale'

/** A quote's discount name (quotes.tier_name) for the portal: "Live offer" becomes "Sale"; others are unchanged. */
export function portalDiscountName(name: string | null): string | null {
  return name?.trim() === OFFER_NAME ? PORTAL_OFFER_NAME : name
}

/** The "?" on a quote's status pill, on the quote lists and on the quote's own page. */
export const QUOTE_STATUS_HELP: Help = {
  what: 'Where the quote stands.',
  points: [
    'Open (yellow): the price is held, so you can order.',
    'At checkout (yellow): someone tapped Place order, but it isn’t paid yet.',
    'Ordered (green): the materials are bought. The order is in Orders.',
    'Price expired, Lost or Cancelled (grey): you can’t order from it now. Open it to see what to do.',
  ],
}

/** The "?" on a quote's total (what the engine's total is: discounted materials plus any known shipping). */
export const QUOTE_TOTAL_HELP: Help = 'What you pay Crazy Seal for these materials, after your discount. It has shipping only if the cost is already known, and no sales tax.'

/** Saved this recently, a quote's row flashes in on the list. */
const FRESH_MS = 3 * 60_000

/** `canDelete`: the viewer makes quotes (quotes.create), so rows that aren't ordered get a delete button. */
export function quoteListRows(quotes: QuoteRow[], projects: Map<string, string>, now: number, opts: { canDelete?: boolean } = {}): QuoteListRow[] {
  return quotes.map((q) => {
    const projectName = q.project_id ? projects.get(q.project_id) : undefined
    return {
      id: q.id,
      number: q.number,
      roof: roofSummary(q.inputs),
      project: q.project_id && projectName ? { id: q.project_id, name: projectName } : null,
      total: q.total,
      ...quoteStatusPill(q, now),
      created: dateShort(q.created_at),
      fresh: now - Date.parse(q.created_at) < FRESH_MS,
      deletable: Boolean(opts.canDelete) && q.status !== 'ordered' && !q.shopify_order_id,
    }
  })
}
