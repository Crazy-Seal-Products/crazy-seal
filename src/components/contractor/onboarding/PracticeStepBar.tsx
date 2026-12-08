import type { ContractorViewer } from '@/lib/contractor/viewer'
import { loadOnboardingView, stepNumber } from '@/lib/onboarding/view'
import { PracticeBar } from './PracticeBar'

/**
 * Getting started's bar on a real page opened from the checklist
 * (?practice=1): Resources for "your marketing", Customer view for "your
 * customer page". Nothing for an account on no team, or before 065.
 */
export async function PracticeStepBar({ viewer, step }: { viewer: ContractorViewer | null; step: 'marketing' | 'page' }) {
  if (!viewer) return null
  const view = await loadOnboardingView(viewer)
  const s = view.available ? view.steps.find((x) => x.key === step) : undefined
  if (!s) return null
  return <PracticeBar step={s} number={stepNumber(view, step)} viewAs={view.viewAs} />
}
