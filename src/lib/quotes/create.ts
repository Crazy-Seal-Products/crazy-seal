import { createAdminClient } from '@/lib/supabase/admin'
import { decideHandoff, missingInfo, offerExpiresAt, priceQuote, roofSummary, type PriceResult } from '@/lib/pricing/engine'
import { loadPricing, type PricingContext } from '@/lib/pricing/load'
import { contractorOrderCount } from '@/lib/pricing/order-count'
import { discountsUnlocked } from '@/lib/onboarding/data'
import { gateDiscounts, type GatedDiscount } from '@/lib/onboarding/gate'
import { getPricingSettings } from '@/lib/pricing/settings'
import { discountLabel, HANDOFF_LABEL, usd, type RoofInputs, type ShipTo } from '@/lib/pricing/types'
import { closeCheckoutFirst, NO_DRAFT } from './checkout'
import { addQuoteEvent } from './events'
import { toQuote } from './data'
import { newQuoteToken } from './token'
import { isActive, type PriceOverride, type QuoteAudience, type QuoteRow, type QuoteSource } from './types'
import { movedCompanyMessage } from '@/lib/contractor/moved'

/**
 * Creating and repricing quotes. Every price comes from the engine
 * (src/lib/pricing/engine.ts) run on the server with the price list's costs
 * and, for a contractor, their order count and tier, less any of those that
 * need onboarding's Qualified while they aren't (src/lib/onboarding/gate.ts).
 * A quote's price is a live offer:
 * it holds pricing_settings.offer_hours (72) from priced_at
 * (expires_at = priced_at + offer_hours). Once it expires it can be
 * refreshed: repricing makes a new revision (revision + 1, priced_at now, a
 * new offer window) at the current price list, costs and discounts.
 */

export class QuoteError extends Error {}

export interface QuoteContractor {
  id: string
  pricing_tier_id: string | null
  payment_terms: 'card' | 'terms'
  rep_id: string | null
  /** For counting the contractor's orders (with its team members' accounts). */
  shopify_customer_ids?: string[] | null
}

/**
 * The quote's Shopify checkout couldn't be closed first (Shopify couldn't
 * delete it, or it was just paid), so nothing changed. Not a QuoteError: a
 * buyer's quote link answers with its own "try again". Staff and portal
 * actions show the message.
 */
export class CheckoutNotClosed extends Error {}

export interface NewQuote {
  audience: QuoteAudience
  source: QuoteSource
  inputs: RoofInputs
  buyer: {
    name: string
    email: string
    phone?: string | null
    company?: string | null
    buyerRole?: string | null
    timeline?: string | null
    zip?: string | null
    shipTo?: ShipTo | null
  }
  contractor?: QuoteContractor | null
  projectId?: string | null
  leadId?: string | null
  repId?: string | null
  createdByProUser?: string | null
  createdByStaff?: string | null
  notes?: string | null
  /** A staff price set while building the quote (Admin > Quotes > New quote): saved with the price made with it. */
  override?: PriceOverride | null
  /** More for the 'created' line's data (the staff builder marks its quotes: flow 'staff_builder'). */
  createdData?: Record<string, unknown>
}

function price(
  ctx: PricingContext,
  q: { audience: QuoteAudience; inputs: RoofInputs; phone?: string | null; shipTo?: ShipTo | null; contractor?: QuoteContractor | null; orderCount?: number | null; override?: QuoteRow['price_override'] },
): PriceResult {
  return priceQuote({
    inputs: q.inputs,
    catalog: ctx.catalog,
    prices: ctx.prices,
    priceList: ctx.settings.price_list,
    settings: ctx.settings,
    tiers: ctx.tiers,
    audience: q.audience,
    contractorTierId: q.contractor?.pricing_tier_id ?? null,
    orderCount: q.orderCount ?? null,
    paymentTerms: q.contractor?.payment_terms ?? null,
    buyer: { phone: q.phone, shipTo: q.shipTo },
    override: q.override ? { discountPct: q.override.discountPct, freight: q.override.freight } : null,
  })
}

/**
 * Settings, tiers, price book and catalog, and the contractor's order count,
 * or a QuoteError. `engine` is the contractor as the engine prices them: their
 * tier and order count less what the onboarding gate locks (`locked`) until
 * they're Qualified.
 */
async function pricingFor(contractor: QuoteContractor | null | undefined): Promise<{
  ctx: PricingContext
  orderCount: number | null
  engine: { contractor: QuoteContractor | null; orderCount: number | null }
  /** The contractor as they'd be priced without the gate, to tell whether `locked` changed the price. */
  raw: { contractor: QuoteContractor | null; orderCount: number | null }
  locked: GatedDiscount[]
}> {
  try {
    const [ctx, orderCount] = await Promise.all([
      loadPricing(),
      contractor ? contractorOrderCount({ id: contractor.id, shopify_customer_ids: contractor.shopify_customer_ids ?? [] }) : Promise.resolve(null),
    ])
    if (!contractor) return { ctx, orderCount, engine: { contractor: null, orderCount }, raw: { contractor: null, orderCount }, locked: [] }
    // Qualified (or keeping their discounts) only matters while Pricing picks a discount that needs it; otherwise it isn't read at all.
    const gated = ctx.settings.qualified_discounts
    const unlocked = gated.length ? await discountsUnlocked(contractor.id, { strict: true }) : true
    const own = gateDiscounts({ contractorTierId: contractor.pricing_tier_id, orderCount }, { gated, unlocked, jobLevels: ctx.settings.job_discounts, tiers: ctx.tiers, offerPct: ctx.settings.offer_discount_pct })
    return {
      ctx,
      orderCount,
      engine: { contractor: { ...contractor, pricing_tier_id: own.contractorTierId }, orderCount: own.orderCount },
      raw: { contractor, orderCount },
      locked: own.locked,
    }
  } catch (err) {
    console.error('[quotes] pricing load failed', err)
    throw new QuoteError('Prices aren’t available right now. Try again in a minute.')
  }
}

type PriceArgs = Omit<Parameters<typeof price>[1], 'contractor' | 'orderCount'>

/**
 * The locked discounts that made this price higher: priced again without the
 * gate, it would cost less. Only those are recorded on the quote's history
 * (and so offer its early refresh once the contractor is Qualified,
 * src/lib/onboarding/requote.ts); a tier smaller than the live offer, or a
 * staff price, records nothing.
 */
function lockedThatCounts(ctx: PricingContext, q: PriceArgs, r: PriceResult, raw: { contractor: QuoteContractor | null; orderCount: number | null }, locked: GatedDiscount[]): GatedDiscount[] {
  if (!locked.length) return []
  return price(ctx, { ...q, ...raw }).total < r.total ? locked : []
}

/**
 * What the quote would cost if it were priced again now, with its own answers
 * and staff price: read only (nothing is saved, no checkout is closed). Throws
 * a QuoteError when prices can't be loaded.
 */
export async function priceQuoteAsNow(quote: QuoteRow): Promise<PriceResult> {
  const contractor = await contractorFor(quote)
  const { ctx, engine } = await pricingFor(contractor)
  return price(ctx, { audience: quote.audience, inputs: quote.inputs, phone: quote.phone, shipTo: quote.ship_to, ...engine, override: quote.price_override })
}

const discountText = (q: Pick<QuoteRow, 'tier_name' | 'discount_pct'>) => (q.discount_pct > 0 ? discountLabel(q.tier_name, q.discount_pct) : 'full price')

function priced(r: PriceResult) {
  return {
    lines: r.lines,
    cost_total: r.cost_total,
    subtotal_full: r.subtotal_full,
    discount_pct: r.discount_pct,
    discount_total: r.discount_total,
    tier_id: r.tier_id,
    tier_name: r.tier_name,
    shipping: r.shipping,
    shipping_total: r.shipping_total,
    total: r.total,
    missing: r.missing,
    handoff: r.handoff,
  }
}

const clip = (v: string | null | undefined, max: number) => (v ?? '').trim().slice(0, max) || null

const CHANGED_SINCE = 'This quote changed since you opened it (someone repriced or changed it). Reload to see it, then make your changes again.'

const SHIP_TO_KEYS = ['name', 'company', 'street', 'street2', 'city', 'state', 'zip', 'phone'] as const

/** Same address, field by field (jsonb doesn't keep key order, so JSON text can't be compared). */
export function sameShipTo(a: ShipTo | null | undefined, b: ShipTo | null | undefined): boolean {
  if (!a || !b) return !a && !b
  return SHIP_TO_KEYS.every((k) => (a[k] ?? null) === (b[k] ?? null))
}

export async function createQuote(input: NewQuote, actor: string): Promise<QuoteRow> {
  const { ctx, orderCount, engine, raw, locked: gatedOut } = await pricingFor(input.contractor)
  const override = input.override ?? null
  const args: PriceArgs = { audience: input.audience, inputs: input.inputs, phone: input.buyer.phone, shipTo: input.buyer.shipTo, override }
  const r = price(ctx, { ...args, ...engine })
  const locked = lockedThatCounts(ctx, args, r, raw, gatedOut)
  if (!r.lines.length) throw new QuoteError('We couldn’t price materials for this roof. Call us and we’ll quote it.')

  const now = new Date()
  const { data, error } = await createAdminClient()
    .from('quotes')
    .insert({
      token: newQuoteToken(),
      audience: input.audience,
      source: input.source,
      contractor_id: input.contractor?.id ?? null,
      project_id: input.projectId ?? null,
      lead_id: input.leadId ?? null,
      rep_id: input.repId ?? input.contractor?.rep_id ?? null,
      created_by_pro_user: input.createdByProUser ?? null,
      created_by_staff: input.createdByStaff ?? null,
      name: clip(input.buyer.name, 120) ?? 'Customer',
      email: input.buyer.email.trim().toLowerCase().slice(0, 160),
      phone: clip(input.buyer.phone, 40),
      company: clip(input.buyer.company, 160),
      buyer_role: clip(input.buyer.buyerRole, 60),
      timeline: clip(input.buyer.timeline, 60),
      zip: clip(input.buyer.zip ?? input.buyer.shipTo?.zip, 10),
      ship_to: input.buyer.shipTo ?? null,
      inputs: input.inputs,
      revision: 1,
      ...priced(r),
      priced_at: now.toISOString(),
      expires_at: new Date(offerExpiresAt(now.getTime(), ctx.settings.offer_hours)).toISOString(),
      notes: clip(input.notes, 3000),
      // Only written when there is one, so an insert without a staff price is the same as before.
      ...(override ? { price_override: override } : {}),
      status: 'open',
    })
    .select('*')
    .single()
  if (error) {
    console.error('[quotes] insert failed', error)
    throw new QuoteError(movedCompanyMessage(error) ?? 'The quote couldn’t be saved. Try again.')
  }
  const quote = toQuote(data as Record<string, unknown>)
  const staffPrice = override
    ? `. Staff price${override.discountPct != null ? `: ${override.discountPct}% off` : ''}${override.freight != null ? `${override.discountPct != null ? ',' : ':'} freight ${usd(override.freight)}` : ''}. ${override.reason}`
    : ''
  await addQuoteEvent(quote.id, 'created', `${quote.number} created: ${roofSummary(quote.inputs)}, ${usd(quote.total)} (${discountText(quote)}, ${r.basis.label.toLowerCase()}), offer good ${ctx.settings.offer_hours} hours${staffPrice}`, {
    actor,
    data: {
      total: quote.total,
      tier: quote.tier_name,
      discount: r.discount_kind,
      basis: r.basis.label,
      orders: orderCount,
      source: quote.source,
      ...(override ? { override } : {}),
      ...(locked.length ? { locked } : {}),
      ...input.createdData,
    },
  })
  if (r.unavailable.length) await addQuoteEvent(quote.id, 'handoff', `The store had nothing to price for: ${r.unavailable.join(', ')}`, { actor: 'Quote builder', data: { unavailable: r.unavailable } })
  else if (quote.handoff) await addQuoteEvent(quote.id, 'handoff', `Goes to staff: ${HANDOFF_LABEL[quote.handoff]}`, { actor: 'Quote builder', data: { handoff: quote.handoff } })
  return quote
}

async function contractorFor(q: Pick<QuoteRow, 'contractor_id'>): Promise<QuoteContractor | null> {
  if (!q.contractor_id) return null
  const { data } = await createAdminClient().from('contractors').select('id, pricing_tier_id, payment_terms, rep_id, shopify_customer_ids').eq('id', q.contractor_id).maybeSingle()
  return data
    ? {
        id: String(data.id),
        pricing_tier_id: data.pricing_tier_id ?? null,
        payment_terms: data.payment_terms === 'terms' ? 'terms' : 'card',
        rep_id: data.rep_id ?? null,
        shopify_customer_ids: Array.isArray(data.shopify_customer_ids) ? (data.shopify_customer_ids as string[]) : [],
      }
    : null
}

/**
 * New answers for a quote from the contractor portal's builder ("Edit
 * quote"): the roof, ship-to, notes and project. `fromRevision` is the
 * revision the builder opened, so changes made on an older one are refused.
 */
export interface QuoteChanges {
  inputs: RoofInputs
  shipTo: ShipTo | null
  notes: string | null
  projectId: string | null
  fromRevision: number
}

/**
 * Prices the quote again from today's price list, costs and discounts (the
 * contractor's order count as of now) and settings: revision + 1, priced_at
 * now, and a new live offer of offer_hours. With `changes`, it's priced from
 * those answers and saves them in the same update. Keeps the staff override,
 * or saves `override` (null removes it) in the same update as the price made
 * with it. A request for a specialist stays with staff unless staff reprice.
 * Its checkout (a draft for the old revision) is closed in Shopify first
 * (closeCheckoutFirst); if that draft was just paid, or Shopify can't close
 * it, nothing is repriced.
 */
export async function repriceQuote(
  quote: QuoteRow,
  opts: { actor: string; reason?: string; staff?: boolean; override?: PriceOverride | null; changes?: QuoteChanges },
): Promise<QuoteRow> {
  const changes = opts.changes
  if (!isActive(quote)) throw new QuoteError(`This quote is ${quote.status}; it can’t be ${changes ? 'changed' : 'repriced'}.`)
  if (changes && quote.revision !== changes.fromRevision) throw new QuoteError(CHANGED_SINCE)
  const ready = await closeCheckoutFirst(quote, { actor: opts.actor, reason: `${changes ? 'saving changes' : 'repricing it'} as revision ${quote.revision + 1}` })
  if (!ready.ok) throw ready.paid || ready.failed ? new CheckoutNotClosed(ready.error) : new QuoteError(ready.error)
  const read = ready.quote
  if (!isActive(read)) throw new QuoteError(`This quote is ${read.status}; it can’t be ${changes ? 'changed' : 'repriced'}.`)
  if (changes && read.revision !== changes.fromRevision) throw new QuoteError(CHANGED_SINCE)
  const override = opts.override !== undefined ? opts.override : read.price_override
  const contractor = await contractorFor(read)
  const { ctx, orderCount, engine, raw, locked: gatedOut } = await pricingFor(contractor)
  const now = Date.now()
  const inputs = changes ? changes.inputs : read.inputs
  const shipTo = changes ? changes.shipTo : read.ship_to
  const args: PriceArgs = { audience: read.audience, inputs, phone: read.phone, shipTo, override }
  const r = price(ctx, { ...args, ...engine })
  const locked = lockedThatCounts(ctx, args, r, raw, gatedOut)
  if (!r.lines.length) throw new QuoteError('Nothing on this quote can be priced right now.')

  const expires = offerExpiresAt(now, ctx.settings.offer_hours)
  const revision = read.revision + 1
  const pricedNow = priced(r)
  // A buyer's own refresh doesn't take a specialist request away from staff.
  if (read.handoff === 'specialist' && !opts.staff) pricedNow.handoff = 'specialist'
  const { data, error } = await createAdminClient()
    .from('quotes')
    .update({
      ...pricedNow,
      ...NO_DRAFT,
      ...(changes ? { inputs, ship_to: shipTo, zip: shipTo?.zip || read.zip, notes: clip(changes.notes, 3000), project_id: changes.projectId } : {}),
      price_override: override,
      revision,
      priced_at: new Date(now).toISOString(),
      expires_at: new Date(expires).toISOString(),
      status: 'open',
      updated_at: new Date(now).toISOString(),
    })
    .eq('id', read.id)
    .eq('revision', read.revision)
    .in('status', ['open', 'checkout'])
    // Its draft was closed above; one made since then means the quote changed.
    .is('shopify_draft_order_id', null)
    .select('*')
    .maybeSingle()
  if (error) throw new QuoteError(error.message)
  if (!data) throw new QuoteError('This quote changed while you were working. Reload and try again.')
  const next = toQuote(data as Record<string, unknown>)
  const change = next.total === read.total ? 'unchanged' : `${usd(read.total)} → ${usd(next.total)}`
  await addQuoteEvent(
    next.id,
    'priced',
    `${changes ? `Changed to ${roofSummary(next.inputs)} and repriced` : 'Repriced'} as revision ${revision}: ${usd(next.total)} (${change}; ${discountText(next)}), offer good ${ctx.settings.offer_hours} hours${opts.reason ? `. ${opts.reason}` : ''}`,
    {
      actor: opts.actor,
      data: { revision, total: next.total, previous_total: read.total, discount_pct: next.discount_pct, tier: next.tier_name, discount: r.discount_kind, basis: r.basis.label, orders: orderCount, expires_at: next.expires_at, ...(locked.length ? { locked } : {}) },
    },
  )
  if (r.unavailable.length) await addQuoteEvent(next.id, 'handoff', `The store had nothing to price for: ${r.unavailable.join(', ')}`, { actor: 'Quote builder', data: { unavailable: r.unavailable } })
  return next
}

/** A buyer email as quotes store it (lowercased), or null for none. */
const cleanEmail = (v: string | null | undefined) => (v ?? '').trim().toLowerCase().slice(0, 160) || null

/** Whether saving these details would change what the quote's draft carries. */
function detailsWouldChange(quote: QuoteRow, info: BuyerInfo): boolean {
  const phone = info.phone !== undefined ? clip(info.phone, 40) : quote.phone
  const shipTo = info.shipTo !== undefined ? info.shipTo : quote.ship_to
  return (
    phone !== quote.phone ||
    !sameShipTo(shipTo, quote.ship_to) ||
    Boolean(info.name?.trim() && clip(info.name, 120) !== quote.name) ||
    (info.company !== undefined && clip(info.company, 160) !== quote.company) ||
    Boolean(cleanEmail(info.email) && cleanEmail(info.email) !== quote.email)
  )
}

/** Details a buyer (or staff for them) can fill in or correct. `email` only from staff (the staff builder's Edit). */
export interface BuyerInfo {
  name?: string | null
  email?: string | null
  phone?: string | null
  company?: string | null
  shipTo?: ShipTo | null
}

/**
 * The buyer filled in details (phone, ship-to address, name): saves them and
 * works out again what's missing and whether the quote still goes to staff.
 * Prices don't change. A no_access handoff (checkout failed) stays until staff
 * or a reprice clears it, and a specialist request until staff act on it.
 * When the details change, its checkout (the draft carries the old ones) is
 * closed in Shopify first (closeCheckoutFirst) and the quote goes back to
 * open; if that draft was just paid, or Shopify can't close it, nothing is
 * saved.
 */
export async function updateBuyerInfo(quote: QuoteRow, info: BuyerInfo, actor: string): Promise<QuoteRow> {
  if (!isActive(quote)) throw new QuoteError(`This quote is ${quote.status}.`)
  if (quote.shopify_draft_order_id && detailsWouldChange(quote, info)) {
    const ready = await closeCheckoutFirst(quote, { actor, reason: 'the buyer’s details changed' })
    if (!ready.ok) throw ready.paid || ready.failed ? new CheckoutNotClosed(ready.error) : new QuoteError(ready.error)
    quote = ready.quote
    if (!isActive(quote)) throw new QuoteError(`This quote is ${quote.status}.`)
  }
  const settings = await getPricingSettings()
  const phone = info.phone !== undefined ? clip(info.phone, 40) : quote.phone
  const shipTo = info.shipTo !== undefined ? info.shipTo : quote.ship_to
  const missing = missingInfo(quote.total, { phone, shipTo }, settings)
  const contractor = await contractorFor(quote)
  const handoff =
    quote.handoff === 'no_access' || quote.handoff === 'specialist'
      ? quote.handoff
      : decideHandoff({ shipping: quote.shipping, audience: quote.audience, paymentTerms: contractor?.payment_terms ?? null, missing })
  const patch: Record<string, unknown> = { phone, ship_to: shipTo, missing, handoff, updated_at: new Date().toISOString() }
  if (info.name?.trim()) patch.name = clip(info.name, 120)
  if (info.company !== undefined) patch.company = clip(info.company, 160)
  if (cleanEmail(info.email)) patch.email = cleanEmail(info.email)
  if (shipTo?.zip) patch.zip = clip(shipTo.zip, 10)
  const detailsChanged =
    phone !== quote.phone ||
    !sameShipTo(shipTo, quote.ship_to) ||
    ('name' in patch && patch.name !== quote.name) ||
    ('company' in patch && patch.company !== quote.company) ||
    ('email' in patch && patch.email !== quote.email)
  let update = createAdminClient()
    .from('quotes')
    .update(patch)
    .eq('id', quote.id)
    .in('status', ['open', 'checkout'])
  // New details only go on a quote with no draft (closed above); one made since then carries the old ones.
  if (detailsChanged) update = update.is('shopify_draft_order_id', null)
  const { data, error } = await update.select('*').maybeSingle()
  if (error) throw new QuoteError(error.message)
  if (!data) throw new QuoteError('This quote changed while you were working. Reload and try again.')
  const next = toQuote(data as Record<string, unknown>)
  const filled = [phone !== quote.phone && phone ? 'phone' : null, !sameShipTo(shipTo, quote.ship_to) && shipTo ? 'ship-to address' : null].filter(Boolean)
  if (filled.length) await addQuoteEvent(next.id, 'note', `Added ${filled.join(' and ')}`, { actor })
  if (next.email !== quote.email) await addQuoteEvent(next.id, 'note', `Email changed from ${quote.email} to ${next.email}`, { actor })
  return next
}
