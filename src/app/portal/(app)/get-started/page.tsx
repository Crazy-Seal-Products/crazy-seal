import type { Metadata } from 'next'
import { requirePortal } from '@/lib/contractor/guard'
import { loadOnboardingView } from '@/lib/onboarding/view'
import { GetStartedView } from '@/components/contractor/onboarding/GetStartedView'

export const metadata: Metadata = { title: 'Get started' }

/**
 * Getting started: the welcome video, then the steps that make a company a
 * Qualified Crazy Seal contractor, one clear next step at a time
 * (src/lib/onboarding/steps.ts). For anyone on a contractor's team; an
 * account on no team goes to the portal home.
 */
export default async function GetStartedPage() {
  const viewer = await requirePortal('dashboard.view')
  const view = await loadOnboardingView(viewer)
  return <GetStartedView view={view} contractorName={viewer.contractorName} />
}
