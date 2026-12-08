import { PREVIEW_COMPANY_ID } from '@/lib/contractor/provision'
import { can } from '@/lib/contractor/roles'
import type { ContractorViewer } from '@/lib/contractor/viewer'
import { contractorOrderCount } from '@/lib/pricing/order-count'
import type { JobDiscount } from '@/lib/pricing/price-list-2027'
import { getPricingSettings } from '@/lib/pricing/settings'
import { getOnboardingContent } from './content'
import type { IntroVideo } from './content-shared'
import { getOnboarding, QUALIFIED_BY_ONBOARDING, stepsDone, type OnboardingRecord } from './data'
import { gateDiscounts, type GatedDiscount } from './gate'
import { nextStep, ONBOARDING_STEPS, onboardingProgress, requiredSteps, STEP_INFO, type OnboardingStep } from './steps'

/**
 * Everything the portal shows about one contractor's onboarding (the
 * dashboard's card, /portal/get-started/), in one plain object for the
 * browser. Server only.
 */

export interface OnboardingStepView {
  key: OnboardingStep
  title: string
  short: string
  what: string
  doneHint: string
  minutes: number
  href: string
  /** done; next (the one to do now); later (after the steps before it); optional (the video before it exists). */
  status: 'done' | 'next' | 'later' | 'optional'
  doneAt: string | null
  doneBy: string | null
  /** This person's role can do the step's real thing (a sales rep can't place orders). */
  canDo: boolean
}

export interface OnboardingView {
  /** False before 065: the portal says getting started isn't switched on yet. */
  available: boolean
  qualifiedAt: string | null
  /** Marked Qualified by Crazy Seal staff rather than by finishing. */
  qualifiedByStaff: boolean
  video: IntroVideo | null
  steps: OnboardingStepView[]
  next: OnboardingStep | null
  progress: { done: number; total: number; minutesLeft: number }
  /** The discounts (picked in Admin > Pricing) this contractor can't use until they're Qualified. */
  locked: GatedDiscount[]
  /** Staff looking in with View as: steps done here don't count. */
  viewAs: boolean
}

const EMPTY_RECORD: OnboardingRecord = { available: false, qualifiedAt: null, qualifiedBy: null, note: null, updatedAt: null, updatedBy: null, steps: {} }

export function buildOnboardingView(input: {
  record: OnboardingRecord
  video: IntroVideo | null
  gated: readonly GatedDiscount[]
  role: ContractorViewer['role']
  tierId: string | null
  /** Their Crazy Seal orders (null when not counted), and the order-count levels, so a locked order discount is one they'd really get. */
  orderCount: number | null
  jobLevels: readonly Pick<JobDiscount, 'minOrders'>[]
  viewAs: boolean
}): OnboardingView {
  const hasVideo = Boolean(input.video)
  const done = stepsDone(input.record)
  const next = nextStep(done, hasVideo)
  const required = requiredSteps(hasVideo)
  const qualified = Boolean(input.record.qualifiedAt)
  const steps = ONBOARDING_STEPS.map((key): OnboardingStepView => {
    const info = STEP_INFO[key]
    const row = input.record.steps[key]
    const status = row ? 'done' : !required.includes(key) ? 'optional' : key === next ? 'next' : 'later'
    return {
      key,
      title: info.title,
      short: info.short,
      what: info.what,
      doneHint: info.done,
      minutes: info.minutes,
      href: info.href,
      status,
      doneAt: row?.at ?? null,
      doneBy: row?.byName ?? null,
      canDo: can(input.role, info.needs),
    }
  })
  return {
    available: input.record.available,
    qualifiedAt: input.record.qualifiedAt,
    qualifiedByStaff: qualified && input.record.qualifiedBy !== QUALIFIED_BY_ONBOARDING,
    video: input.video,
    steps,
    next,
    progress: onboardingProgress(done, hasVideo),
    locked: gateDiscounts({ contractorTierId: input.tierId, orderCount: input.orderCount }, { gated: input.gated, qualified, jobLevels: input.jobLevels }).locked,
    viewAs: input.viewAs,
  }
}

/** The view for the person looking at their company's portal. View as's stand-in company (an account on no team) has none. */
export async function loadOnboardingView(viewer: ContractorViewer): Promise<OnboardingView> {
  const standIn = viewer.contractor.id === PREVIEW_COMPANY_ID
  const [record, content, settings] = await Promise.all([
    standIn ? Promise.resolve({ ...EMPTY_RECORD }) : getOnboarding(viewer.contractor.id),
    getOnboardingContent(),
    getPricingSettings().catch((err) => {
      console.error('[onboarding] pricing settings', err)
      return null
    }),
  ])
  const gated = settings?.qualified_discounts ?? []
  // Counted only when it can be locked: the order-count discount needs Qualified and they aren't yet.
  const orderCount =
    gated.includes('jobs') && !record.qualifiedAt
      ? await contractorOrderCount(viewer.contractor).catch((err) => {
          console.error('[onboarding] order count', err)
          return null
        })
      : null
  return buildOnboardingView({
    record,
    video: content.video,
    gated,
    role: viewer.role,
    tierId: viewer.contractor.pricing_tier_id,
    orderCount,
    jobLevels: settings?.job_discounts ?? [],
    viewAs: Boolean(viewer.viewAs),
  })
}

/** A step's number in the list the contractor sees (the video counts only once there is one). */
export function stepNumber(view: Pick<OnboardingView, 'steps'>, key: OnboardingStep): number {
  return view.steps.filter((s) => s.status !== 'optional').findIndex((s) => s.key === key) + 1
}
