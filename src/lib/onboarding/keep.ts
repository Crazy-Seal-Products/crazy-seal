import { createAdminClient } from '@/lib/supabase/admin'
import { contractorOrderCount } from '@/lib/pricing/order-count'
import type { JobDiscount } from '@/lib/pricing/price-list-2027'
import { KEPT_ALREADY_HAD } from './data'
import type { GatedDiscount } from './gate'

/**
 * Contractors who already get a discount keep it. When Admin > Pricing ticks
 * a contractor discount in "Needs Qualified", every contractor who gets that
 * discount today is marked as keeping their discounts
 * (contractor_onboarding.discounts_kept_at) before the tick is saved, so no
 * quote of theirs is priced without it. They still see getting started and
 * become Qualified when they finish, like everyone. The user, 2026-12-10:
 * "the contractors that are already getting their discount ... should get
 * it, but they should still go through the onboarding process".
 *
 * Who gets it today: an assigned tier that's an active contractor tier with a
 * discount; an order count at or over the first order-count level (counted as
 * quotes count it, contractorOrderCount). Server only. Throws when it can't
 * tell, so the tick isn't saved half-checked.
 */

const PAGE = 1000
const CHUNK = 100

type Page<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>

/** Every row of a read, a page at a time (a read returns at most 1,000). */
async function every<T>(read: (from: number, to: number) => Page<T>, what: string): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await read(from, from + PAGE - 1)
    if (error) throw new Error(`${what}: ${error.message}`)
    out.push(...(data ?? []))
    if (!data || data.length < PAGE) return out
  }
}

function chunks<T>(list: readonly T[], size = CHUNK): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

export interface KeepContext {
  jobLevels: readonly JobDiscount[]
  tiers: readonly { id: string; active: boolean; audience: string; discount_pct: number }[]
}

interface ContractorRow {
  id: string
  pricing_tier_id: string | null
  shopify_customer_ids: string[] | null
}

/** The contractors who get any of these discounts today. */
export async function contractorsWithDiscount(kinds: readonly GatedDiscount[], ctx: KeepContext): Promise<string[]> {
  if (!kinds.length) return []
  const db = createAdminClient()
  const contractors = await every<ContractorRow>((a, b) => db.from('contractors').select('id, pricing_tier_id, shopify_customer_ids').order('id').range(a, b), 'contractors')
  const out = new Set<string>()

  if (kinds.includes('tier')) {
    const tiers = new Set(ctx.tiers.filter((t) => t.active && t.audience === 'contractor' && Number(t.discount_pct) > 0).map((t) => t.id))
    for (const c of contractors) if (c.pricing_tier_id && tiers.has(c.pricing_tier_id)) out.add(c.id)
  }

  const levels = ctx.jobLevels.filter((l) => Number(l.pct) > 0 && Number.isFinite(l.minOrders))
  if (kinds.includes('jobs') && levels.length) {
    const first = Math.min(...levels.map((l) => l.minOrders))
    // A quick upper bound first: every order of every customer linked to the contractor or its active members.
    // Only those it puts at the first level or over are counted exactly, the way quotes count them.
    const members = await every<{ contractor_id: string; pro_user_id: string }>(
      (a, b) => db.from('contractor_members').select('contractor_id, pro_user_id').eq('status', 'active').order('pro_user_id').range(a, b),
      'contractor_members',
    )
    const savedBy = new Map<string, string>()
    for (const ids of chunks([...new Set(members.map((m) => m.pro_user_id))])) {
      const { data, error } = await db.from('pro_users').select('id, shopify_customer_id').in('id', ids)
      if (error) throw new Error(`pro_users: ${error.message}`)
      for (const u of (data ?? []) as { id: string; shopify_customer_id: string | null }[]) if (u.shopify_customer_id) savedBy.set(u.id, u.shopify_customer_id)
    }
    const orders = await every<{ customer_shopify_id: string | null }>(
      (a, b) =>
        db
          .from('shopify_orders')
          .select('shopify_id, customer_shopify_id')
          .not('customer_shopify_id', 'is', null)
          .is('deleted_at', null)
          .is('cancelled_at', null)
          .eq('test', false)
          .order('shopify_id')
          .range(a, b),
      'shopify_orders',
    )
    const perCustomer = new Map<string, number>()
    for (const o of orders) if (o.customer_shopify_id) perCustomer.set(o.customer_shopify_id, (perCustomer.get(o.customer_shopify_id) ?? 0) + 1)
    const memberCustomers = new Map<string, string[]>()
    for (const m of members) {
      const id = savedBy.get(m.pro_user_id)
      if (id) memberCustomers.set(m.contractor_id, [...(memberCustomers.get(m.contractor_id) ?? []), id])
    }
    for (const c of contractors) {
      if (out.has(c.id)) continue
      const ids = new Set([...(c.shopify_customer_ids ?? []).filter(Boolean), ...(memberCustomers.get(c.id) ?? [])])
      let most = 0
      for (const id of ids) most += perCustomer.get(id) ?? 0
      if (most < first) continue
      if ((await contractorOrderCount({ id: c.id, shopify_customer_ids: c.shopify_customer_ids ?? [] })) >= first) out.add(c.id)
    }
  }
  return [...out]
}

/**
 * Marks every contractor who gets one of these discounts today as keeping
 * their discounts, unless they already are. Returns how many it marked.
 */
export async function keepExistingDiscounts(kinds: readonly GatedDiscount[], ctx: KeepContext): Promise<number> {
  const ids = await contractorsWithDiscount(kinds, ctx)
  if (!ids.length) return 0
  const db = createAdminClient()
  const already = new Set<string>()
  for (const part of chunks(ids)) {
    const { data, error } = await db.from('contractor_onboarding').select('contractor_id').in('contractor_id', part).not('discounts_kept_at', 'is', null)
    if (error) throw new Error(`contractor_onboarding: ${error.message}`)
    for (const r of (data ?? []) as { contractor_id: string }[]) already.add(r.contractor_id)
  }
  const fresh = ids.filter((id) => !already.has(id))
  const at = new Date().toISOString()
  for (const part of chunks(fresh, 500)) {
    // Only these two columns: a row that exists keeps its Qualified and note.
    const { error } = await db.from('contractor_onboarding').upsert(
      part.map((contractor_id) => ({ contractor_id, discounts_kept_at: at, discounts_kept_by: KEPT_ALREADY_HAD })),
      { onConflict: 'contractor_id' },
    )
    if (error) throw new Error(`contractor_onboarding keep: ${error.message}`)
  }
  return fresh.length
}
