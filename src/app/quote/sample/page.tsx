import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { BuyerQuoteView } from '@/components/quotes/BuyerQuoteView'
import { isLocalQuotePreview } from '@/lib/pricing/builder-live'
import { offerExpiresAt, priceQuote } from '@/lib/pricing/engine'
import { loadPricing } from '@/lib/pricing/load'
import type { RoofInputs } from '@/lib/pricing/types'
import type { QuoteRow } from '@/lib/quotes/types'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Sample quote',
  robots: { index: false, follow: false, nocache: true },
}

/**
 * A made-up quote drawn with the buyer's quote page, for looking at the page
 * on a developer's machine without saving anything: only under `next dev`
 * with QUOTE_MODE_PREVIEW=1 (a 404 everywhere else, production included).
 * Nothing is written. ?state= email (just saved), rep (saved with a sales rep
 * request), open, or expired.
 */
export default async function SampleQuotePage({ searchParams }: { searchParams: Promise<{ state?: string }> }) {
  if (!isLocalQuotePreview()) notFound()
  const state = (await searchParams).state ?? 'email'
  const ctx = await loadPricing()
  const inputs: RoofInputs = { application: 'rv', installMethod: 'over-existing', sqft: null, rvLengthFt: 32, seamsFt: 0, color: 'White' }
  const r = priceQuote({
    inputs,
    catalog: ctx.catalog,
    prices: ctx.prices,
    priceList: ctx.settings.price_list,
    settings: ctx.settings,
    tiers: ctx.tiers,
    audience: 'public',
    contractorTierId: null,
    orderCount: null,
    paymentTerms: null,
    buyer: { phone: '813-555-0123', shipTo: null },
  })
  const now = new Date().getTime()
  const pricedAt = state === 'expired' ? now - (ctx.settings.offer_hours + 5) * 3_600_000 : now - 20 * 60_000
  const iso = (ms: number) => new Date(ms).toISOString()
  const quote: QuoteRow = {
    id: '00000000-0000-4000-8000-000000000000',
    number: 'Q-SAMPLE',
    token: '0'.repeat(32),
    audience: 'public',
    source: 'builder',
    contractor_id: null,
    project_id: null,
    lead_id: null,
    rep_id: null,
    created_by_pro_user: null,
    created_by_staff: null,
    name: 'Sam Sample',
    email: 'sam@example.com',
    phone: '813-555-0123',
    company: null,
    buyer_role: 'RV owner',
    timeline: 'As soon as possible',
    zip: null,
    ship_to: null,
    inputs,
    revision: 1,
    lines: r.lines,
    cost_total: null,
    subtotal_full: r.subtotal_full,
    discount_pct: r.discount_pct,
    discount_total: r.discount_total,
    tier_id: r.tier_id,
    tier_name: r.tier_name,
    shipping: r.shipping,
    shipping_total: r.shipping_total,
    total: r.total,
    priced_at: iso(pricedAt),
    expires_at: iso(offerExpiresAt(pricedAt, ctx.settings.offer_hours)),
    price_override: null,
    proposal: null,
    notes: null,
    status: 'open',
    checkout_at: null,
    handoff: state === 'rep' ? 'specialist' : null,
    shopify_draft_order_id: null,
    invoice_url: null,
    draft_revision: null,
    shopify_order_id: null,
    ordered_at: null,
    reminder_sent_at: null,
    reoffered_at: null,
    viewed_at: iso(now),
    lost_reason: null,
    created_at: iso(pricedAt),
    updated_at: iso(pricedAt),
    missing: r.missing,
  }
  return <BuyerQuoteView quote={quote} now={now} hours={ctx.settings.offer_hours} saved={state === 'email' || state === 'rep' ? state : undefined} />
}
