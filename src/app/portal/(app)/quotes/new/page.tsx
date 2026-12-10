import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { requirePortal } from '@/lib/contractor/guard'
import { can } from '@/lib/contractor/roles'
import { clientPricing, loadPricing } from '@/lib/pricing/load'
import { contractorOrderCount } from '@/lib/pricing/order-count'
import { unlockedIfGated } from '@/lib/onboarding/data'
import { gateDiscounts } from '@/lib/onboarding/gate'
import { SUPPORT_PHONE } from '@/lib/pro/config'
import { listContractorQuotes } from '@/lib/quotes/data'
import { contractorPriceLabel, projectNames, quotableProjects } from '@/lib/quotes/portal'
import { PortalQuoteBuilder } from '@/components/quotes/PortalQuoteBuilder'
import { PortalQuotesTable } from '@/components/quotes/PortalQuoteParts'
import { portalDiscountName, quoteListRows } from '@/components/quotes/portal-quote-rows'
import { Panel, ViewHeader } from '@/components/portal/ui'
import { LockedDiscountNote } from '@/components/contractor/onboarding/LockedDiscountNote'

export const metadata: Metadata = { title: 'New quote' }

type SearchParams = Promise<Record<string, string | string[] | undefined>>

/** How many of the latest quotes show under the builder. */
const RECENT = 6

/** The roof sizes the pricing engine takes (parseRoofInputs), for ?sqft=. */
const MIN_SQFT = 10
const MAX_SQFT = 2_000_000

/**
 * A new materials quote (Thermo's quote builder layout). ?project=<id> opens
 * it on that project, with the roof and site filled in; ?sqft=<n> (a roof
 * record with no project) fills in just the roof size. Prices come from the
 * price list (retail or the roof's project band) less the contractor's best
 * discount: the live offer, their order-count level (their Crazy Seal orders)
 * or their assigned tier (contractors.pricing_tier_id), less any that need
 * onboarding's Qualified while they aren't (LockedDiscountNote says so). The
 * latest quotes show under the builder.
 */
export default async function NewPortalQuotePage({ searchParams }: { searchParams: SearchParams }) {
  const viewer = await requirePortal('quotes.create')
  const sp = await searchParams
  const projectParam = typeof sp.project === 'string' ? sp.project : null
  const sqftParam = typeof sp.sqft === 'string' ? Number(sp.sqft) : NaN
  const sqft = Number.isFinite(sqftParam) && sqftParam >= MIN_SQFT && sqftParam <= MAX_SQFT ? Math.round(sqftParam) : null
  const seesQuotes = can(viewer.role, 'quotes.view')
  const mine = !can(viewer.role, 'sales.view_all')

  const pricingLoad = loadPricing().catch((err) => {
    console.error('[portal quotes] pricing load failed', err)
    return null
  })
  const [ctx, orderCount, unlocked, projects, quotes] = await Promise.all([
    pricingLoad,
    // Only the preview's discount depends on it; the server counts again when the quote is saved.
    contractorOrderCount(viewer.contractor).catch((err) => {
      console.error('[portal quotes] order count failed', err)
      return null
    }),
    unlockedIfGated(viewer.contractor.id, pricingLoad.then((p) => p?.settings)),
    quotableProjects(viewer),
    seesQuotes
      ? listContractorQuotes(viewer.contractor.id, { createdBy: mine ? viewer.proUserId : null, limit: RECENT }).catch((err) => {
          console.error('[portal quotes] recent quotes failed', err)
          return []
        })
      : Promise.resolve([]),
  ])
  if (!ctx) {
    return (
      <>
        <ViewHeader
          kicker="Quote builder"
          title="Price a roof in minutes"
          help="This is where you price the Crazy Seal materials for a roof. Crazy Seal’s prices couldn’t load just now, so try again in a minute."
        />
        <Panel>
          <p className="text-sm text-[var(--p-muted)]">Prices aren’t available right now. Try again in a minute, or call Crazy Seal at {SUPPORT_PHONE}.</p>
        </Panel>
      </>
    )
  }

  const c = viewer.contractor
  // Their tier and order count, less what needs onboarding's Qualified (the server prices it the same way).
  const own = gateDiscounts({ contractorTierId: c.pricing_tier_id, orderCount }, { gated: ctx.settings.qualified_discounts, unlocked, jobLevels: ctx.settings.job_discounts, tiers: ctx.tiers, offerPct: ctx.settings.offer_discount_pct })
  const pricing = clientPricing(ctx, { audience: 'contractor', contractorTierId: own.contractorTierId, paymentTerms: c.payment_terms, orderCount: own.orderCount })
  const names = quotes.length ? await projectNames(c.id, quotes.map((q) => q.project_id ?? '')) : new Map<string, string>()

  // A link to quote a project that's complete, lost or not this viewer's: say so rather than
  // quietly making a quote with no project.
  const droppedProject = Boolean(projectParam) && !projects.some((p) => p.id === projectParam)
  // The size only applies to a quote with no project (a project fills in its own roof).
  const roofSqft = sqft && !projects.some((p) => p.id === projectParam) ? sqft : null

  return (
    <>
      {droppedProject && (
        <p role="status" className="mb-4 rounded-xl bg-white/[0.04] px-4 py-3 text-sm text-[var(--p-muted)] ring-1 ring-white/[0.07]">
          That project is complete, lost or not one of yours, so this quote won’t be on it. Pick another project below, or leave it without one.
        </p>
      )}
      <LockedDiscountNote locked={own.locked} />
      {roofSqft && (
        <p role="status" className="mb-4 rounded-xl bg-white/[0.04] px-4 py-3 text-sm text-[var(--p-muted)] ring-1 ring-white/[0.07]">
          The roof’s size, {roofSqft.toLocaleString('en-US')} sq ft, is filled in. Pick what you’re sealing below to see it.
        </p>
      )}
      <PortalQuoteBuilder
        pricing={pricing}
        projects={projects}
        initialProjectId={projects.some((p) => p.id === projectParam) ? projectParam : null}
        initialSqft={roofSqft}
        tierLabel={contractorPriceLabel({ pricing_tier_id: own.contractorTierId }, ctx.tiers, ctx.settings, own.orderCount, portalDiscountName)}
        terms={c.payment_terms === 'terms'}
        contractorName={viewer.contractorName}
        recent={
          quotes.length > 0 ? (
            <Panel className="overflow-hidden !p-0" delay={0.15}>
              <div className="flex items-center justify-between gap-3 border-b border-[var(--p-line)] px-5 py-4">
                <h2 className="text-base font-bold text-[var(--p-ink)] md:text-lg">Recent quotes</h2>
                <Link href="/portal/quotes/" className="group inline-flex items-center gap-1 text-xs font-semibold text-[var(--p-primary)] hover:underline">
                  All quotes <ArrowRight className="h-3.5 w-3.5 transition group-hover:translate-x-0.5" />
                </Link>
              </div>
              <PortalQuotesTable rows={quoteListRows(quotes, names, new Date().getTime(), { canDelete: true })} />
            </Panel>
          ) : null
        }
      />
    </>
  )
}
