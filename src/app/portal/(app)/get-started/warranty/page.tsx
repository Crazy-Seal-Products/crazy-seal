import type { Metadata } from 'next'
import { requirePortal } from '@/lib/contractor/guard'
import { STEP_INFO } from '@/lib/onboarding/steps'
import { loadOnboardingView, stepNumber } from '@/lib/onboarding/view'
import { ViewHeader } from '@/components/portal/ui'
import { PracticeBanner } from '@/components/contractor/onboarding/PracticeBanner'
import { PracticeWarrantyForm } from '@/components/contractor/onboarding/PracticeWarrantyForm'
import { StepGate } from '@/components/contractor/onboarding/StepGate'

export const metadata: Metadata = { title: 'Practice warranty' }

/**
 * Getting started's practice warranty: the real registration form for the
 * practice order. Photos stay on this device; nothing is filed or emailed.
 */
export default async function PracticeWarrantyPage() {
  const viewer = await requirePortal('dashboard.view')
  const view = await loadOnboardingView(viewer)
  const step = view.steps.find((s) => s.key === 'warranty')
  const banner = <PracticeBanner number={stepNumber(view, 'warranty')} title={STEP_INFO.warranty.title} viewAs={view.viewAs} />
  if (!view.available || !step || step.status === 'later') {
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
        kicker="50 year warranty"
        title="Register a practice warranty"
        description="When a real job is done, you fill in this same form for the roof’s owner. Use made-up details here: it’s practice."
        help={{
          what: 'The real warranty form, for your practice order. It’s practice: nothing is filed, and no one gets an email.',
          points: [
            'Fill in each numbered step. The ones with a * are needed.',
            'Add at least one before photo and one after photo. Any pictures will do: they stay on your phone or computer and aren’t uploaded.',
            'Tap Register this warranty at the end.',
          ],
        }}
      />
      {!step.canDo && !view.viewAs && (
        <p className="mb-5 rounded-2xl bg-white/[0.04] px-4 py-3 text-sm text-[var(--p-muted)] ring-1 ring-white/[0.07]">
          Your role can’t register warranties. Ask your company’s owner or an admin to do this step.
        </p>
      )}
      <PracticeWarrantyForm installer={{ name: viewer.name, phone: viewer.contractor.phone ?? viewer.user.phone ?? '', email: viewer.email }} />
    </>
  )
}
