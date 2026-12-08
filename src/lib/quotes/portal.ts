import { createAdminClient } from '@/lib/supabase/admin'
import { can, seesRecord } from '@/lib/contractor/roles'
import type { ContractorViewer } from '@/lib/contractor/viewer'
import { pickDiscount } from '@/lib/pricing/engine'
import { tierLite } from '@/lib/pricing/tiers'
import { discountLabel, type PricingSettings, type PricingTier, type ShipTo } from '@/lib/pricing/types'
import { getQuote } from './data'
import type { QuoteRow } from './types'

/** Reads for the contractor portal's quote pages, scoped to the viewer. Server only. */

/** The quote, when it's the viewer's contractor's and their role may see it. */
export async function getPortalQuote(viewer: ContractorViewer, id: string): Promise<QuoteRow | null> {
  // Quotes, or ordering (which opens a quote to order it): anyone else has no quote to open.
  if (!can(viewer, 'quotes.view') && !can(viewer, 'orders.create')) return null
  const quote = await getQuote(id)
  if (!quote || quote.contractor_id !== viewer.contractor.id) return null
  // Roles that see the whole company (including operations, who order) see every quote; a sales rep, their own.
  return seesRecord(viewer, [quote.created_by_pro_user]) ? quote : null
}

export interface QuoteProject {
  id: string
  name: string
  stage: string
  roof_type: string | null
  sqft: number | null
  seams: number | null
  color: string | null
  site: ShipTo | null
}

/** Projects the viewer can quote: their contractor's open ones (only their own unless they see everyone's work); none without Jobs. */
export async function quotableProjects(viewer: ContractorViewer): Promise<QuoteProject[]> {
  if (!can(viewer, 'projects.view')) return []
  const { data, error } = await createAdminClient()
    .from('contractor_projects')
    .select('id, name, stage, roof_type, sqft, seams, color, site, assigned_to, created_by, ops_lead_id, updated_at')
    .eq('contractor_id', viewer.contractor.id)
    .not('stage', 'in', '(complete,lost)')
    .order('updated_at', { ascending: false })
    .limit(300)
  if (error) throw new Error(`contractor_projects: ${error.message}`)
  return (data ?? [])
    .filter((p) => seesRecord(viewer, [p.assigned_to, p.created_by, p.ops_lead_id]))
    .map((p) => ({ id: p.id, name: p.name, stage: p.stage, roof_type: p.roof_type, sqft: p.sqft, seams: p.seams, color: p.color, site: (p.site as ShipTo | null) ?? null }))
}

/**
 * Project names for the viewer's quote pages: none for someone without Jobs (a Team member who quotes but
 * wasn't given the pipeline sees no project names or links).
 */
export async function projectNamesFor(viewer: ContractorViewer, ids: string[]): Promise<Map<string, string>> {
  return can(viewer, 'projects.view') ? projectNames(viewer.contractor.id, ids) : new Map()
}

export async function projectNames(contractorId: string, ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))]
  if (!unique.length) return new Map()
  const { data } = await createAdminClient().from('contractor_projects').select('id, name').eq('contractor_id', contractorId).in('id', unique)
  return new Map((data ?? []).map((p) => [p.id as string, p.name as string]))
}

/**
 * The contractor's standing discount (before any volume tier a big quote may
 * reach): "Contractor 26+ orders 20% off", "Military 20% off", "Live offer
 * 10% off", or "full price". `rename` changes the discount's name (the
 * portal shows the live offer as "Sale": portalDiscountName).
 */
export function contractorPriceLabel(
  c: { pricing_tier_id: string | null },
  tiers: PricingTier[],
  settings: Pick<PricingSettings, 'offer_discount_pct' | 'job_discounts'>,
  orderCount: number | null,
  rename: (name: string) => string | null = (name) => name,
): string {
  const d = pickDiscount({
    offerPct: settings.offer_discount_pct,
    jobDiscounts: settings.job_discounts,
    tiers: tiers.map(tierLite),
    audience: 'contractor',
    contractorTierId: c.pricing_tier_id,
    orderCount,
    subtotalFull: 0,
  })
  return d ? `${discountLabel(rename(d.name), d.pct)} off` : 'full price'
}

/**
 * Who a new proposal is for: the quote's project's customer (name, email,
 * phone) and its job site, else the quote's ship-to. A saved proposal keeps
 * what the contractor typed. The job site needs Jobs and the customer's
 * details need Customers: a Team member without them starts from the ship-to.
 */
export async function proposalPrefill(
  viewer: ContractorViewer,
  quote: Pick<QuoteRow, 'project_id' | 'ship_to'>,
): Promise<{ customerName: string | null; customerEmail: string | null; customerPhone: string | null; siteAddress: string | null }> {
  const line = (s: ShipTo | null | undefined) =>
    s ? [s.street, s.city, [s.state, s.zip].filter(Boolean).join(' ')].map((x) => x?.trim()).filter(Boolean).join(', ') || null : null
  const out = { customerName: null as string | null, customerEmail: null as string | null, customerPhone: null as string | null, siteAddress: line(quote.ship_to) }
  if (!quote.project_id || !can(viewer, 'projects.view')) return out
  const db = createAdminClient()
  const { data: project } = await db.from('contractor_projects').select('customer_id, site').eq('id', quote.project_id).eq('contractor_id', viewer.contractor.id).maybeSingle()
  if (!project) return out
  out.siteAddress = line(project.site as ShipTo | null) ?? out.siteAddress
  if (!project.customer_id || !can(viewer, 'customers.view')) return out
  const { data: c } = await db.from('contractor_customers').select('name, contact_name, email, phone').eq('id', project.customer_id).eq('contractor_id', viewer.contractor.id).maybeSingle()
  if (!c) return out
  return { ...out, customerName: (c.contact_name as string | null) || (c.name as string | null), customerEmail: c.email as string | null, customerPhone: c.phone as string | null }
}
