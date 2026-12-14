import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { requirePortal } from '@/lib/contractor/guard'
import { can } from '@/lib/contractor/roles'
import { getOnboarding } from '@/lib/onboarding/data'
import { readPracticeKit, readPracticeOrder } from '@/lib/onboarding/practice'
import { STEP_INFO } from '@/lib/onboarding/steps'
import { loadOnboardingView, stepNumber } from '@/lib/onboarding/view'
import { ViewHeader } from '@/components/portal/ui'
import { PracticeBanner } from '@/components/contractor/onboarding/PracticeBanner'
import { PracticeOrderView } from '@/components/contractor/onboarding/PracticeOrderView'
import { StepGate } from '@/components/contractor/onboarding/StepGate'

export const metadata: Metadata = { title: 'Practice order' }

/**
 * Getting started's practice order (step 2): the practice quote, Change it,
 * and Place practice order (nothing goes to Shopify, nothing is charged), then
 * what happens with a real order.
 */
export default async function PracticeOrderPage() {
  const viewer = await requirePortal('dashboard.view')
  // The practice quote shows real prices: not for a Team member without See prices.
  if (!can(viewer, 'prices.view')) notFound()
  const [view, record] = await Promise.all([loadOnboardingView(viewer), getOnboarding(viewer.contractor.id)])
  const step = view.steps.find((s) => s.key === 'order')
  const kit = readPracticeKit(record.steps.quote?.data)
  const banner = <PracticeBanner number={stepNumber(view, 'order')} title={STEP_INFO.order.title} viewAs={view.viewAs} />
  if (!view.available || !step || step.status === 'later' || !kit) {
    return (
      <>
        {banner}
        <StepGate view={view} />
      </>
    )
  }
  return (
    <>
      {banner}
      <ViewHeader
        kicker="Practice quote"
        title="Order your practice quote"
        description="This is how a saved quote looks. On a real one, you open it from your saved quotes (Quote builder in the menu), change it if you need to, then place the order."
        help={{
          what: 'Your practice kit as a quote, ready to order. It’s practice: nothing is charged, shipped or sent to your customer.',
          points: ['Change it: back to the quote builder with your answers.', 'Place practice order: finishes this step.'],
        }}
      />
      <PracticeOrderView
        kit={kit}
        order={readPracticeOrder(record.steps.order?.data)}
        contractorName={viewer.contractorName}
        canOrder={can(viewer, STEP_INFO.order.needs)}
        canQuote={can(viewer, STEP_INFO.quote.needs)}
        viewAs={view.viewAs}
        held={view.held}
        whoCan={step.whoCan}
      />
    </>
  )
}
