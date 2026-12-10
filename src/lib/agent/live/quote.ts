import { parseRoofInputs, priceQuote, roofSummary } from '@/lib/pricing/engine'
import { loadPricing, type ClientPricing } from '@/lib/pricing/load'
import { HANDOFF_LABEL, MISSING_LABEL, type RoofInputs } from '@/lib/pricing/types'
import { adminClientPricing, adminQuoteContractorContext } from '@/lib/quotes/admin-builder'
import { getRepRoster } from '@/lib/portal/admin/reps'
import type { AdminQuoteInput } from '@/lib/quotes/admin-create'
import { cleanDraft, emptyDraft, type LiveQuoteItem, type QuoteDraft, type QuotePreview } from './work'

/**
 * The quote Curtis Live builds: what he heard merged into the draft, what's
 * still missing, and the kit and price worked out by the same engine the
 * builders use (priceQuote), at the buyer's price. Nothing is saved here:
 * save_quote hands the draft to createAdminQuote, which checks and prices it
 * again.
 */

/** What the model sends to the quote tool, in its own words (flat, so it's easy to fill). */
export type QuoteChanges = {
  for?: 'customer' | 'contractor'
  contractor_id?: string | null
  contractor_name?: string | null
  name?: string | null
  email?: string | null
  phone?: string | null
  company?: string | null
  street?: string | null
  city?: string | null
  state?: string | null
  zip?: string | null
  roof?: 'rv' | 'commercial' | 'residential' | null
  over?: 'existing' | 'deck' | null
  sqft?: number | null
  rv_length_ft?: number | null
  seams_ft?: number | null
  color?: 'White' | 'Gray' | 'Tan' | null
  notes?: string | null
}

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k)

/** The draft with the changes on top. A field sent as null is cleared; one left out is kept. */
export function applyChanges(draft: QuoteDraft, c: QuoteChanges): QuoteDraft {
  const next: QuoteDraft = JSON.parse(JSON.stringify(draft))
  if (c.for === 'contractor') next.audience = 'contractor'
  if (c.for === 'customer') {
    next.audience = 'public'
    next.contractor = null
  }
  if (has(c, 'contractor_id')) {
    next.contractor = c.contractor_id ? { id: c.contractor_id, name: c.contractor_name?.trim() || next.contractor?.name || 'Contractor' } : null
    if (c.contractor_id) next.audience = 'contractor'
  }
  for (const k of ['name', 'email', 'phone', 'company', 'street', 'city', 'state', 'zip'] as const) {
    if (has(c, k)) next.buyer[k] = c[k] ?? null
  }
  if (has(c, 'roof')) {
    next.roof.application = c.roof ?? null
    // Seams aren't asked for an RV (its kit has its own patch): drop any given for a flat roof.
    if (c.roof === 'rv') next.roof.seamsFt = null
  }
  if (has(c, 'over')) next.roof.installMethod = c.over === 'deck' ? 'direct-to-deck' : c.over === 'existing' ? 'over-existing' : null
  if (has(c, 'sqft')) next.roof.sqft = c.sqft ?? null
  if (has(c, 'rv_length_ft')) next.roof.rvLengthFt = c.rv_length_ft ?? null
  if (has(c, 'seams_ft')) next.roof.seamsFt = c.seams_ft ?? null
  if (has(c, 'color')) next.roof.color = c.color ?? null
  if (has(c, 'notes')) next.notes = c.notes ?? null
  // Cleaned like anything the browser sends: bad values drop out here rather than reach the engine.
  return cleanDraft(next)
}

/** The roof as the pricing engine takes it, or why not yet. */
export function roofInputs(draft: QuoteDraft): RoofInputs | { error: string } {
  const r = draft.roof
  return parseRoofInputs({
    application: r.application,
    installMethod: r.installMethod,
    color: r.color,
    sqft: r.application === 'rv' ? null : r.sqft,
    rvLengthFt: r.application === 'rv' ? r.rvLengthFt : null,
    seamsFt: r.application === 'rv' ? 0 : (r.seamsFt ?? 0),
  })
}

/** What still keeps it from being priced or saved, in the order Curtis should ask. */
export function draftMissing(draft: QuoteDraft): string[] {
  const out: string[] = []
  const r = draft.roof
  if (draft.audience === 'contractor' && !draft.contractor) out.push('which contractor it’s for')
  if (!r.application) out.push('the roof: RV, commercial flat roof or residential flat roof')
  if (!r.installMethod) out.push('what it goes over: the existing roof or bare wood decking')
  if (r.application === 'rv' && r.rvLengthFt == null) out.push('the RV’s length in feet')
  if (r.application && r.application !== 'rv' && r.sqft == null) out.push('the roof’s area in square feet')
  if (!r.color) out.push('the color: White, Gray or Tan')
  if (!draft.buyer.name) out.push('the buyer’s name')
  if (!draft.buyer.email) out.push('the buyer’s email')
  return out
}

async function pricingFor(draft: QuoteDraft): Promise<ClientPricing | { error: string }> {
  const ctx = await loadPricing()
  if (draft.audience !== 'contractor') return adminClientPricing(ctx, { audience: 'public' }, false)
  if (!draft.contractor) return { error: 'Pick the contractor first: their price depends on it.' }
  const found = await adminQuoteContractorContext(draft.contractor.id, { ctx, showCost: false, roster: await getRepRoster() })
  return found ? found.pricing : { error: 'That contractor wasn’t found.' }
}

/** The kit and price for the draft, or why it can't be priced yet. Never throws for a bad draft; throws if prices can't load. */
export async function previewDraft(draft: QuoteDraft): Promise<{ preview: QuotePreview | null; problem: string | null }> {
  const r = draft.roof
  // Not enough to price yet: no problem to report, just nothing to show.
  if (!r.application || !r.installMethod || !r.color || (r.application === 'rv' ? r.rvLengthFt == null : r.sqft == null)) return { preview: null, problem: null }
  const inputs = roofInputs(draft)
  if ('error' in inputs) return { preview: null, problem: inputs.error }
  const pricing = await pricingFor(draft)
  if ('error' in pricing) return { preview: null, problem: pricing.error }
  const shipTo = draft.buyer.zip || draft.buyer.street ? { street: draft.buyer.street, city: draft.buyer.city, state: draft.buyer.state, zip: draft.buyer.zip } : null
  const result = priceQuote({
    inputs,
    catalog: pricing.catalog,
    prices: pricing.prices,
    priceList: pricing.priceList,
    settings: pricing.settings,
    tiers: pricing.tiers,
    audience: pricing.audience,
    contractorTierId: pricing.contractorTierId,
    orderCount: pricing.orderCount,
    paymentTerms: pricing.paymentTerms,
    buyer: { phone: draft.buyer.phone, shipTo },
    override: null,
  })
  const handoff = result.handoff
    ? `${HANDOFF_LABEL[result.handoff]}${result.missing.length ? `: needs ${result.missing.map((m) => MISSING_LABEL[m].toLowerCase()).join(' and ')}` : ''}`
    : null
  return {
    problem: null,
    preview: {
      summary: roofSummary(inputs),
      lines: result.lines.map((l) => ({
        title: [l.product_title, l.variant_title && l.variant_title !== 'Default Title' ? l.variant_title : null].filter(Boolean).join(' · '),
        quantity: l.quantity,
        unitPrice: l.unit_price,
        total: l.line_total,
        detail: l.detail,
      })),
      subtotalFull: result.subtotal_full,
      discountPct: result.discount_pct,
      discountName: result.tier_name,
      discountTotal: result.discount_total,
      shipping: result.shipping,
      shippingTotal: result.shipping_total,
      total: result.total,
      unavailable: result.unavailable,
      handoff,
    },
  }
}

/** A fresh quote item for the board. */
export function newQuoteItem(id: string): LiveQuoteItem {
  return { kind: 'quote', id, status: 'draft', draft: emptyDraft(), preview: null, missing: draftMissing(emptyDraft()), problem: null, saved: null, sent: null, updatedAt: new Date().toISOString() }
}

/** The draft as the staff builder's save takes it (createAdminQuote). */
export function toAdminQuoteInput(draft: QuoteDraft, send: boolean): AdminQuoteInput {
  const b = draft.buyer
  return {
    audience: draft.audience,
    contractorId: draft.contractor?.id ?? null,
    projectId: null,
    inputs: {
      application: draft.roof.application,
      installMethod: draft.roof.installMethod,
      color: draft.roof.color,
      sqft: draft.roof.application === 'rv' ? null : draft.roof.sqft,
      rvLengthFt: draft.roof.application === 'rv' ? draft.roof.rvLengthFt : null,
      seamsFt: draft.roof.application === 'rv' ? 0 : (draft.roof.seamsFt ?? 0),
    },
    name: b.name ?? '',
    email: b.email ?? '',
    phone: b.phone,
    company: b.company,
    shipTo: b.street || b.city || b.state || b.zip ? { name: b.name, company: b.company, street: b.street, city: b.city, state: b.state, zip: b.zip } : null,
    notes: draft.notes,
    staffPrice: null,
    send,
  }
}

/** One line for a card or the policy check: "Dana Lopez <dana@abc.com>, 28 ft RV (224 sq ft), over existing roof, White". */
export function draftLine(draft: QuoteDraft): string {
  const who = draft.audience === 'contractor' ? `${draft.contractor?.name ?? 'a contractor'}${draft.buyer.name ? ` (${draft.buyer.name})` : ''}` : (draft.buyer.name ?? 'the buyer')
  const inputs = roofInputs(draft)
  return `${who}${draft.buyer.email ? ` <${draft.buyer.email}>` : ''}${'error' in inputs ? '' : `, ${roofSummary(inputs)}`}`
}
