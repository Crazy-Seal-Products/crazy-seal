import { pickDiscount, type Discount } from '@/lib/pricing/engine'
import { clientPricing, loadPricing, type ClientPricing } from '@/lib/pricing/load'
import { contractorOrderCount } from '@/lib/pricing/order-count'
import { unlockedIfGated } from '@/lib/onboarding/data'
import { gateDiscounts, type GatedDiscount } from '@/lib/onboarding/gate'
import { clientPriceList, type ClientPriceList } from '@/lib/pricing/price-list-2027'
import { getPricingSettings } from '@/lib/pricing/settings'
import { listTiers, tierLite } from '@/lib/pricing/tiers'
import type { Coverage, PricingSettings, PricingTier } from '@/lib/pricing/types'
import type { ContractorViewer } from './viewer'

/**
 * Crazy Seal's prices for one contractor, read once for the Catalog, Systems
 * and Customer view pages: the price list and coverage, the contractor's
 * discount (the single best of the live offer, their order-count level and
 * their assigned tier, as quotes pick it, less any that need onboarding's
 * Qualified while they aren't) and, when the store can be read, the live
 * catalog priced for the browser (no costs). Server only.
 */
export interface ContractorPricing {
  /** For server components only: it holds Crazy Seal's costs. */
  settings: PricingSettings
  tiers: PricingTier[]
  /** The contractor's Crazy Seal orders; null when they couldn't be counted. */
  orderCount: number | null
  discount: Discount | null
  /** Their discounts that need onboarding's Qualified, while they aren't. */
  locked: GatedDiscount[]
  /** The order-count levels need Qualified and they aren't yet (whether or not they reach one). */
  levelsWait: boolean
  /** Safe for the browser. */
  priceList: ClientPriceList
  coverage: Coverage
  /** The engine's inputs for the browser (no costs); null when the live catalog couldn't be read. */
  pricing: ClientPricing | null
}

export async function loadContractorPricing(viewer: ContractorViewer): Promise<ContractorPricing> {
  const c = viewer.contractor
  const pricingLoad = loadPricing().catch((err) => {
    console.error('[portal products] pricing load failed', err)
    return null
  })
  const [ctx, counted, unlocked] = await Promise.all([
    pricingLoad,
    contractorOrderCount(c).catch((err) => {
      console.error('[portal products] order count failed', err)
      return null
    }),
    unlockedIfGated(c.id, pricingLoad.then((p) => p?.settings)),
  ])
  // Without the live catalog the prices still come from the database (an error there is the page's error, as on quotes).
  const [settings, tiers] = ctx ? [ctx.settings, ctx.tiers] : await Promise.all([getPricingSettings(), listTiers()])
  const { contractorTierId, orderCount, locked } = gateDiscounts({ contractorTierId: c.pricing_tier_id, orderCount: counted }, { gated: settings.qualified_discounts, unlocked, jobLevels: settings.job_discounts, tiers, offerPct: settings.offer_discount_pct })
  const discount = pickDiscount({
    offerPct: settings.offer_discount_pct,
    jobDiscounts: settings.job_discounts,
    tiers: tiers.map(tierLite),
    audience: 'contractor',
    contractorTierId,
    orderCount,
    subtotalFull: 0,
  })
  return {
    settings,
    tiers,
    orderCount: counted,
    discount,
    locked,
    levelsWait: settings.qualified_discounts.includes('jobs') && !unlocked,
    priceList: clientPriceList(settings.price_list),
    coverage: settings.coverage,
    pricing: ctx ? clientPricing(ctx, { audience: 'contractor', contractorTierId, paymentTerms: c.payment_terms, orderCount }) : null,
  }
}
