import type { Metadata } from 'next'
import Link from 'next/link'
import { can } from '@/lib/contractor/roles'
import { notFound } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { requirePortal } from '@/lib/contractor/guard'
import { getContractorViewer } from '@/lib/contractor/viewer'
import { clientPricing, loadPricing } from '@/lib/pricing/load'
import { contractorOrderCount } from '@/lib/pricing/order-count'
import { unlockedIfGated } from '@/lib/onboarding/data'
import { LockedDiscountNote } from '@/components/contractor/onboarding/LockedDiscountNote'
import { gateDiscounts } from '@/lib/onboarding/gate'
import { SUPPORT_PHONE } from '@/lib/pro/config'
import { listQuoteEvents } from '@/lib/quotes/events'
import { editLock, termsOrderRequested } from '@/lib/quotes/locks'
import { contractorPriceLabel, getPortalQuote, projectNamesFor, quotableProjects } from '@/lib/quotes/portal'
import { PortalQuoteBuilder, type QuoteProjectOption } from '@/components/quotes/PortalQuoteBuilder'
import { portalDiscountName } from '@/components/quotes/portal-quote-rows'
import { Panel, ViewHeader } from '@/components/portal/ui'

type Params = Promise<{ id: string }>

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const viewer = await getContractorViewer()
  const quote = viewer && can(viewer, 'quotes.create') ? await getPortalQuote(viewer, (await params).id) : null
  return { title: quote ? `Edit ${quote.number}` : 'Edit quote' }
}

/**
 * "Edit quote": the quote builder opened on a saved quote, with its roof,
 * ship-to, notes and project filled in. Saving makes the next revision at
 * today's prices (updatePortalQuote). An ordered or closed quote, or one a
 * contractor on terms already asked Crazy Seal to invoice, can't be changed
 * (editLock): the page says why.
 */
export default async function EditPortalQuotePage({ params }: { params: Params }) {
  const viewer = await requirePortal('quotes.create')
  const quote = await getPortalQuote(viewer, (await params).id)
  if (!quote) notFound()

  const back = (
    <Link href={`/portal/quotes/${quote.id}/`} className="group mb-4 inline-flex items-center gap-1.5 text-sm text-[var(--p-muted)] transition hover:text-[var(--p-ink)]">
      <ArrowLeft className="h-4 w-4 transition group-hover:-translate-x-0.5" /> Quote {quote.number}
    </Link>
  )
  const events = await listQuoteEvents(quote.id, 200)
  const locked = editLock(quote, termsOrderRequested(events))
  if (locked) {
    return (
      <>
        {back}
        <ViewHeader
          kicker={`Quote builder · ${quote.number}`}
          title="This quote can’t be changed"
          help="A quote that is ordered or closed, or that you asked Crazy Seal to bill you for, can’t be changed. The reason is below."
        />
        <Panel>
          <p className="text-sm text-[var(--p-muted)]">{locked}</p>
        </Panel>
      </>
    )
  }

  const pricingLoad = loadPricing().catch((err) => {
    console.error('[portal quotes] pricing load failed', err)
    return null
  })
  const [ctx, orderCount, unlocked, quotable] = await Promise.all([
    pricingLoad,
    contractorOrderCount(viewer.contractor).catch((err) => {
      console.error('[portal quotes] order count failed', err)
      return null
    }),
    unlockedIfGated(viewer.contractor.id, pricingLoad.then((p) => p?.settings)),
    quotableProjects(viewer),
  ])
  if (!ctx) {
    return (
      <>
        {back}
        <ViewHeader
          kicker={`Quote builder · ${quote.number}`}
          title="Change this quote"
          help="This is where you change a saved quote. Crazy Seal’s prices couldn’t load just now, so try again in a minute. Your saved quote hasn’t changed."
        />
        <Panel>
          <p className="text-sm text-[var(--p-muted)]">Prices aren’t available right now. Try again in a minute, or call Crazy Seal at {SUPPORT_PHONE}.</p>
        </Panel>
      </>
    )
  }

  // The project it's on stays in the list even when it's now complete or lost (the builder can keep it).
  let projects: QuoteProjectOption[] = quotable
  if (quote.project_id && !quotable.some((p) => p.id === quote.project_id)) {
    const name = (await projectNamesFor(viewer, [quote.project_id])).get(quote.project_id)
    if (name) projects = [{ id: quote.project_id, name, stage: '', roof_type: null, sqft: null, seams: null, color: null, site: null }, ...quotable]
  }

  const c = viewer.contractor
  // Their tier and order count, less what needs onboarding's Qualified (the server prices it the same way).
  const own = gateDiscounts({ contractorTierId: c.pricing_tier_id, orderCount }, { gated: ctx.settings.qualified_discounts, unlocked, jobLevels: ctx.settings.job_discounts, tiers: ctx.tiers, offerPct: ctx.settings.offer_discount_pct })
  const pricing = clientPricing(ctx, { audience: 'contractor', contractorTierId: own.contractorTierId, paymentTerms: c.payment_terms, orderCount: own.orderCount })

  return (
    <>
      <LockedDiscountNote locked={own.locked} />
      <PortalQuoteBuilder
      key={`${quote.id}:${quote.revision}`}
      pricing={pricing}
      projects={projects}
      initialProjectId={null}
      tierLabel={contractorPriceLabel({ pricing_tier_id: own.contractorTierId }, ctx.tiers, ctx.settings, own.orderCount, portalDiscountName)}
      terms={c.payment_terms === 'terms'}
      contractorName={viewer.contractorName}
      editing={{
        id: quote.id,
        number: quote.number,
        revision: quote.revision,
        total: quote.total,
        expiresAt: quote.expires_at,
        projectId: quote.project_id,
        inputs: quote.inputs,
        shipTo: quote.ship_to,
        notes: quote.notes,
        checkoutOpen: Boolean(quote.shopify_draft_order_id),
      }}
      />
    </>
  )
}
