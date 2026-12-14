/**
 * The onboarding gate on contractor discounts. Admin > Pricing picks which
 * contractor discounts need Qualified (pricing_settings.qualified_discounts,
 * 065): the order-count levels ('jobs') and an assigned contractor tier
 * ('tier'). Nothing is picked by default, so nothing changes until staff
 * choose. Until a contractor is Qualified, a picked discount is left out of
 * what the quote engine gets (their tier and order count), so the engine's
 * own choice of the single best discount (pickDiscount) is unchanged: the
 * live offer and public volume tiers, which anyone gets, still apply, and so
 * does a staff price. Contractors who already get a discount when Pricing
 * ticks it keep their discounts (src/lib/onboarding/keep.ts); everyone still
 * goes through getting started.
 *
 * Plain module: the browser's price preview uses the same answer.
 */

import type { JobDiscount } from '@/lib/pricing/price-list-2027'

export const GATEABLE_DISCOUNTS = ['jobs', 'tier'] as const
export type GatedDiscount = (typeof GATEABLE_DISCOUNTS)[number]

export const GATED_DISCOUNT_INFO: Record<GatedDiscount, { label: string; help: string; locked: string }> = {
  jobs: {
    label: 'Order-count discounts',
    help: 'The discount a contractor earns from how many orders they’ve placed (on the Price list, like 20% from 26 orders).',
    locked: 'your discount for the number of orders you’ve placed',
  },
  tier: {
    label: 'Assigned contractor tier',
    help: 'A contractor tier staff gave this contractor on their admin page.',
    locked: 'the discount tier Crazy Seal gave you',
  },
}

/** The saved list, cleaned: only known discounts, each once, in a fixed order. */
export function normalizeGated(raw: unknown): GatedDiscount[] {
  const list = Array.isArray(raw) ? raw : []
  return GATEABLE_DISCOUNTS.filter((d) => list.includes(d))
}

/** What the engine takes about a contractor's own discounts (PriceRequest / ClientPricing). */
export interface ContractorDiscountInputs {
  contractorTierId: string | null
  orderCount: number | null
}

export interface GatedInputs extends ContractorDiscountInputs {
  /** The picked discounts this contractor would get now but can't until Qualified; empty once unlocked or when none is picked. */
  locked: GatedDiscount[]
}

/** What the gate needs to know about the contractor's discounts, to name only one that would really apply. */
export interface GateOptions {
  gated: readonly GatedDiscount[]
  /** Qualified, or keeping their discounts (they already had one when Pricing ticked it): nothing is held back. */
  unlocked: boolean
  /** The order-count levels (pricing_settings.job_discounts). */
  jobLevels: readonly JobDiscount[]
  /** The pricing tiers (an assigned tier counts only while it's an active contractor tier). */
  tiers: readonly { id: string; active: boolean; audience: string; discount_pct: number }[]
  /** The live offer everyone gets: a locked discount no bigger than it would change nothing. */
  offerPct: number
}

/** The best order-count level an order count reaches, as a percent, or 0. */
function levelPct(orderCount: number | null, levels: readonly JobDiscount[]): number {
  if (orderCount == null || !Number.isFinite(orderCount)) return 0
  return levels.filter((l) => orderCount >= l.minOrders).reduce((best, l) => Math.max(best, Number(l.pct) || 0), 0)
}

/**
 * The contractor's tier and order count as the engine should see them: a
 * picked discount is dropped until they're Qualified. `locked` lists what was
 * dropped that would really lower their price today, so the portal never
 * promises a discount that changes nothing: an active contractor tier, or an
 * order-count level they reach, bigger than what they get anyway (the live
 * offer, and their other contractor discount when it isn't picked). Volume
 * tiers depend on a quote's size, so a quote records exactly whether its
 * price was lower without the gate (src/lib/quotes/create.ts).
 */
export function gateDiscounts(raw: ContractorDiscountInputs, gate: GateOptions): GatedInputs {
  if (gate.unlocked || !gate.gated.length) return { ...raw, locked: [] }
  const tier = gate.gated.includes('tier')
  const jobs = gate.gated.includes('jobs')
  const offer = Number(gate.offerPct) || 0
  const tierPct = (() => {
    const t = raw.contractorTierId ? gate.tiers.find((x) => x.id === raw.contractorTierId && x.active && x.audience === 'contractor') : undefined
    return t ? Number(t.discount_pct) || 0 : 0
  })()
  const jobPct = levelPct(raw.orderCount, gate.jobLevels)
  // What they get without the picked discounts (the engine takes the single best one).
  const anyway = Math.max(offer, tier ? 0 : tierPct, jobs ? 0 : jobPct)
  return {
    contractorTierId: tier ? null : raw.contractorTierId,
    orderCount: jobs ? null : raw.orderCount,
    locked: GATEABLE_DISCOUNTS.filter((d) => (d === 'tier' ? tier && tierPct > anyway : jobs && jobPct > anyway)),
  }
}

/** "your discount for the number of orders you’ve placed and the discount tier Crazy Seal gave you" */
export function lockedPhrase(locked: readonly GatedDiscount[]): string {
  const parts = locked.map((d) => GATED_DISCOUNT_INFO[d].locked)
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : (parts[0] ?? '')
}
