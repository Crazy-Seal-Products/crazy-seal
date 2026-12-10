import type { PortalAdmin } from '@/lib/portal/admin/auth'
import { getPricingSettings } from '@/lib/pricing/settings'
import type { PriceOverride } from './types'

/**
 * A staff price typed into the staff builder (a discount that replaces every
 * other one, a freight amount, and why), checked the way the quote page's
 * Price override checks it (overrideQuotePrice in ./admin-actions): a percent
 * from 0 to 99.99, a dollar amount, a reason, and for a Sales rep no more off
 * than Pricing → Rules allows (rep_max_discount_pct).
 */

export interface StaffPriceInput {
  /** Percent off the full price, '' for none. */
  discountPct?: string | null
  /** Freight in dollars, '' for none. */
  freight?: string | null
  reason?: string | null
}

const parse = (v: unknown, max: number) => {
  const s = String(v ?? '').replace(/[$,%\s]/g, '')
  if (!s) return null
  const n = Number(s)
  return Number.isFinite(n) && n >= 0 && n <= max ? n : NaN
}

/**
 * The override to save (null for none), or what's wrong with it.
 *
 * `keep` (Edit before checkout): the quote's override now. A Sales rep keeping the price an Admin
 * set, the same discount and freight on the same roof (`sameRoof`), isn't held to their limit:
 * they aren't setting it, as a reprice always kept it. Anything more is only what a rep could
 * always do (Price override held every discount over their limit to it): a changed roof, or new
 * freight beside that discount, needs an Admin.
 */
export async function staffPriceFrom(
  admin: Pick<PortalAdmin, 'role' | 'email'>,
  input: StaffPriceInput | null | undefined,
  opts: { keep?: PriceOverride | null; sameRoof?: boolean } = {},
): Promise<{ override: PriceOverride | null } | { error: string }> {
  if (!input) return { override: null }
  const discountPct = parse(input.discountPct, 99.99)
  const freight = parse(input.freight, 1_000_000)
  if (Number.isNaN(discountPct)) return { error: 'The staff discount is a percent from 0 to 99.' }
  if (Number.isNaN(freight)) return { error: 'Freight is a dollar amount.' }
  if (discountPct == null && freight == null) return { override: null }
  // Freight alone needs no reason typed: pricing the freight is the reason.
  const reason = String(input.reason ?? '').trim().slice(0, 500) || (discountPct == null ? 'Freight quoted by staff' : '')
  if (!reason) return { error: 'Say why you set a staff discount (the buyer won’t see it).' }
  const approvedBefore = opts.keep?.discountPct != null && opts.keep.discountPct === discountPct
  const kept = approvedBefore && (opts.keep?.freight ?? null) === freight && opts.sameRoof === true
  if (admin.role === 'sales_rep' && discountPct != null && !kept) {
    const settings = await getPricingSettings().catch(() => null)
    if (!settings) return { error: 'Could not check the discount limit. Try again.' }
    if (discountPct > settings.rep_max_discount_pct) {
      return {
        error: approvedBefore
          ? opts.sameRoof === true
            ? `Sales reps can discount up to ${settings.rep_max_discount_pct}%. To change the freight on a quote with the ${discountPct}% an Admin approved, ask an Admin.`
            : `Sales reps can discount up to ${settings.rep_max_discount_pct}%. The ${discountPct}% an Admin approved was for the roof as it was: ask an Admin to approve it again for this one.`
          : opts.keep?.discountPct != null && discountPct < opts.keep.discountPct
            ? `Sales reps can discount up to ${settings.rep_max_discount_pct}%. To change the ${opts.keep.discountPct}% an Admin approved, ask an Admin, or set ${settings.rep_max_discount_pct}% or less.`
            : `Sales reps can discount up to ${settings.rep_max_discount_pct}%. Ask an Admin for a bigger discount.`,
      }
    }
  }
  return { override: { discountPct, freight, reason, by: admin.email, at: new Date().toISOString() } }
}

/** Whether two overrides set the same price (who set it, when and why don't matter). */
export function samePrice(a: PriceOverride | null, b: PriceOverride | null): boolean {
  return (a?.discountPct ?? null) === (b?.discountPct ?? null) && (a?.freight ?? null) === (b?.freight ?? null)
}
