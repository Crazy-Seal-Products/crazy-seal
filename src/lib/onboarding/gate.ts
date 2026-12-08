/**
 * The onboarding gate on contractor discounts. Admin > Pricing picks which
 * contractor discounts need Qualified (pricing_settings.qualified_discounts,
 * 065): the order-count levels ('jobs') and an assigned contractor tier
 * ('tier'). Nothing is picked by default, so nothing changes until staff
 * choose. Until a contractor is Qualified, a picked discount is left out of
 * what the quote engine gets (their tier and order count), so the engine's
 * own choice of the single best discount (pickDiscount) is unchanged: the
 * live offer and public volume tiers, which anyone gets, still apply, and so
 * does a staff price. Applies to every contractor; none is exempt.
 *
 * Plain module: the browser's price preview uses the same answer.
 */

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
  /** The picked discounts this contractor can't use yet; empty once Qualified or when none is picked. */
  locked: GatedDiscount[]
}

/**
 * The contractor's tier and order count as the engine should see them: a
 * picked discount is dropped until they're Qualified. `locked` lists what was
 * dropped (the tier only when they have one), for the portal to explain.
 */
export function gateDiscounts(raw: ContractorDiscountInputs, gate: { gated: readonly GatedDiscount[]; qualified: boolean }): GatedInputs {
  if (gate.qualified || !gate.gated.length) return { ...raw, locked: [] }
  const tier = gate.gated.includes('tier')
  const jobs = gate.gated.includes('jobs')
  return {
    contractorTierId: tier ? null : raw.contractorTierId,
    orderCount: jobs ? null : raw.orderCount,
    locked: GATEABLE_DISCOUNTS.filter((d) => (d === 'tier' ? tier && Boolean(raw.contractorTierId) : jobs)),
  }
}

/** "your discount for the number of orders you’ve placed and the discount tier Crazy Seal gave you" */
export function lockedPhrase(locked: readonly GatedDiscount[]): string {
  const parts = locked.map((d) => GATED_DISCOUNT_INFO[d].locked)
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : (parts[0] ?? '')
}
