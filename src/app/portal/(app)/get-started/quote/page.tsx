import type { Metadata } from 'next'
import { requirePortal } from '@/lib/contractor/guard'
import { getOnboarding, unlockedIfGated } from '@/lib/onboarding/data'
import { gateDiscounts } from '@/lib/onboarding/gate'
import { readPracticeKit } from '@/lib/onboarding/practice'
import { STEP_INFO } from '@/lib/onboarding/steps'
import { loadOnboardingView, stepNumber } from '@/lib/onboarding/view'
import { clientPricing, loadPricing } from '@/lib/pricing/load'
import { contractorOrderCount } from '@/lib/pricing/order-count'
import { contractorPriceLabel } from '@/lib/quotes/portal'
import { portalDiscountName } from '@/components/quotes/portal-quote-rows'
import { Panel } from '@/components/portal/ui'
import { LockedDiscountNote } from '@/components/contractor/onboarding/LockedDiscountNote'
import { PracticeBanner } from '@/components/contractor/onboarding/PracticeBanner'
import { PracticeKitBuilder } from '@/components/contractor/onboarding/PracticeKitBuilder'
import { StepGate } from '@/components/contractor/onboarding/StepGate'

export const metadata: Metadata = { title: 'Build a quote' }

/**
 * Getting started's first step, Build a quote: the real quote builder at this
 * contractor's own prices (through the onboarding gate, as a real quote),
 * whose Save keeps the answers as practice and goes on to the practice order.
 * Nothing is saved to the saved quotes list. Opens with the last practice
 * quote's answers when there is one.
 */
export default async function PracticeKitPage() {
  const viewer = await requirePortal('dashboard.view')
  const c = viewer.contractor
  const pricingLoad = loadPricing().catch((err) => {
    console.error('[get started] pricing load failed', err)
    return null
  })
  const [view, record, ctx, orderCount, unlocked] = await Promise.all([
    loadOnboardingView(viewer),
    getOnboarding(c.id),
    pricingLoad,
    contractorOrderCount(c).catch((err) => {
      console.error('[get started] order count failed', err)
      return null
    }),
    unlockedIfGated(c.id, pricingLoad.then((p) => p?.settings)),
  ])
  const step = view.steps.find((s) => s.key === 'quote')
  const banner = (ready: boolean) => <PracticeBanner number={stepNumber(view, 'quote')} title={STEP_INFO.quote.title} viewAs={view.viewAs} back={!ready} />
  if (!view.available || !step || step.status === 'later') {
    return (
      <>
        {banner(false)}
        <StepGate view={view} />
      </>
    )
  }
  if (!step.canDo) {
    return (
      <>
        {banner(false)}
        <Panel>
          <p className="text-sm text-[var(--p-muted)]">Your access can’t build quotes. Ask {step.whoCan.length ? step.whoCan.join(' or ') : 'your company’s owner or an admin'} to do this step; it counts for everyone.</p>
        </Panel>
      </>
    )
  }
  if (!ctx) {
    return (
      <>
        {banner(false)}
        <Panel>
          <p className="text-sm text-[var(--p-muted)]">Prices aren’t available right now. Try again in a minute, or ask Crazy Curtis.</p>
        </Panel>
      </>
    )
  }
  const own = gateDiscounts({ contractorTierId: c.pricing_tier_id, orderCount }, { gated: ctx.settings.qualified_discounts, unlocked, jobLevels: ctx.settings.job_discounts, tiers: ctx.tiers, offerPct: ctx.settings.offer_discount_pct })
  const kit = readPracticeKit(record.steps.quote?.data)
  return (
    <>
      {/* The builder has its own way back (All steps). */}
      {banner(true)}
      <LockedDiscountNote locked={own.locked} practice />
      <PracticeKitBuilder
        pricing={clientPricing(ctx, { audience: 'contractor', contractorTierId: own.contractorTierId, paymentTerms: c.payment_terms, orderCount: own.orderCount })}
        tierLabel={contractorPriceLabel({ pricing_tier_id: own.contractorTierId }, ctx.tiers, ctx.settings, own.orderCount, portalDiscountName)}
        terms={c.payment_terms === 'terms'}
        contractorName={viewer.contractorName}
        initial={kit ? { inputs: kit.inputs, shipTo: kit.shipTo } : null}
      />
    </>
  )
}
