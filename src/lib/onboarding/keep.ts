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
 * quotes count it, contractorOrderCount, including orders through a team
 * member's verified Shopify customer). Server only. Throws when it can't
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
    // Counted the way quotes count them (contractorOrderCount). A contractor with team members can have
    // orders through a member's verified Shopify customer, which only that count finds, so every one of
    // those is counted. One with no members has only its linked customers: a quick total of their
    // orders first, and an exact count only for those it puts at the first level or over.
    const members = await every<{ contractor_id: string }>(
      (a, b) => db.from('contractor_members').select('contractor_id, pro_user_id').eq('status', 'active').order('pro_user_id').range(a, b),
      'contractor_members',
    )
    const withMembers = new Set(members.map((m) => m.contractor_id))
    const linked = contractors.filter((c) => !withMembers.has(c.id) && (c.shopify_customer_ids ?? []).some(Boolean))
    const perCustomer = new Map<string, number>()
    if (linked.length) {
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
      for (const o of orders) if (o.customer_shopify_id) perCustomer.set(o.customer_shopify_id, (perCustomer.get(o.customer_shopify_id) ?? 0) + 1)
    }
    const toCount = contractors.filter((c) => {
      if (out.has(c.id)) return false
      if (withMembers.has(c.id)) return true
      let most = 0
      for (const id of new Set((c.shopify_customer_ids ?? []).filter(Boolean))) most += perCustomer.get(id) ?? 0
      return most >= first
    })
    // A few at a time, so a long list doesn't run one by one (or all at once).
    for (const batch of chunks(toCount, 8)) {
      const counts = await Promise.all(batch.map((c) => contractorOrderCount({ id: c.id, shopify_customer_ids: c.shopify_customer_ids ?? [] })))
      batch.forEach((c, k) => {
        if (counts[k] >= first) out.add(c.id)
      })
    }
  }
  return [...out]
}

/**
 * Marks every contractor who gets one of these discounts today as keeping
 * their discounts. One staff kept by hand is re-marked as having had it, so
 * "Stop keeping" can't take it away later; the date stays. Returns how many
 * were newly marked.
 */
export async function keepExistingDiscounts(kinds: readonly GatedDiscount[], ctx: KeepContext): Promise<number> {
  const ids = await contractorsWithDiscount(kinds, ctx)
  if (!ids.length) return 0
  const db = createAdminClient()
  const already = new Map<string, string | null>()
  for (const part of chunks(ids)) {
    const { data, error } = await db.from('contractor_onboarding').select('contractor_id, discounts_kept_by').in('contractor_id', part).not('discounts_kept_at', 'is', null)
    if (error) throw new Error(`contractor_onboarding: ${error.message}`)
    for (const r of (data ?? []) as { contractor_id: string; discounts_kept_by: string | null }[]) already.set(r.contractor_id, r.discounts_kept_by)
  }
  const byStaff = [...already].filter(([, by]) => by !== KEPT_ALREADY_HAD).map(([id]) => id)
  for (const part of chunks(byStaff)) {
    const { error } = await db.from('contractor_onboarding').update({ discounts_kept_by: KEPT_ALREADY_HAD }).in('contractor_id', part)
    if (error) throw new Error(`contractor_onboarding keep: ${error.message}`)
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
