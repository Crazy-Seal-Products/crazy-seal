import { PREVIEW_COMPANY_ID } from '@/lib/contractor/provision'
import { can, type Grant } from '@/lib/contractor/roles'
import type { ContractorViewer } from '@/lib/contractor/viewer'
import { contractorOrderCount } from '@/lib/pricing/order-count'
import type { JobDiscount } from '@/lib/pricing/price-list-2027'
import { getPricingSettings } from '@/lib/pricing/settings'
import { listTiers } from '@/lib/pricing/tiers'
import { getOnboardingContent } from './content'
import { portalVideo, type IntroVideo, type PortalIntroVideo } from './content-shared'
import { getOnboarding, QUALIFIED_BY_ONBOARDING, stepsDone, type OnboardingRecord } from './data'
import { gateDiscounts, type GatedDiscount, type GateOptions } from './gate'
import { onboardingCounts } from './intro'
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
  /** The welcome video, without who saved it. */
  video: PortalIntroVideo | null
  steps: OnboardingStepView[]
  next: OnboardingStep | null
  progress: { done: number; total: number; minutesLeft: number }
  /** The discounts (picked in Admin > Pricing) this contractor can't use until they're Qualified. */
  locked: GatedDiscount[]
  /** Some contractor discount needs Qualified (Admin > Pricing): only then can qualifying change a price, or a saved quote need Refresh my price. */
  gatesDiscounts: boolean
  /** Not Qualified yet, but their discounts apply anyway (they already had one when Pricing ticked it, or staff kept them). They still get started. */
  discountsKept: boolean
  /** Staff looking in with View as of a real contractor: steps done here don't count (in a demo they do, so this is false). */
  viewAs: boolean
}

const EMPTY_RECORD: OnboardingRecord = { available: false, qualifiedAt: null, qualifiedBy: null, note: null, discountsKeptAt: null, discountsKeptBy: null, updatedAt: null, updatedBy: null, steps: {} }

export function buildOnboardingView(input: {
  record: OnboardingRecord
  video: IntroVideo | null
  gated: readonly GatedDiscount[]
  /** The whole person (role and, for a Team member, their switches): what they may do. */
  grant: Grant
  tierId: string | null
  /** Their Crazy Seal orders (null when not counted), the order-count levels, the tiers and the live offer, so a locked discount is one they'd really get. */
  orderCount: number | null
  jobLevels: readonly JobDiscount[]
  tiers: GateOptions['tiers']
  offerPct: number
  viewAs: boolean
}): OnboardingView {
  const hasVideo = Boolean(input.video)
  const done = stepsDone(input.record)
  const next = nextStep(done, hasVideo)
  const required = requiredSteps(hasVideo)
  const qualified = Boolean(input.record.qualifiedAt)
  const kept = Boolean(input.record.discountsKeptAt)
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
      canDo: can(input.grant, info.needs),
    }
  })
  return {
    available: input.record.available,
    qualifiedAt: input.record.qualifiedAt,
    qualifiedByStaff: qualified && input.record.qualifiedBy !== QUALIFIED_BY_ONBOARDING,
    video: portalVideo(input.video),
    steps,
    next,
    progress: onboardingProgress(done, hasVideo),
    locked: gateDiscounts({ contractorTierId: input.tierId, orderCount: input.orderCount }, { gated: input.gated, unlocked: qualified || kept, jobLevels: input.jobLevels, tiers: input.tiers, offerPct: input.offerPct }).locked,
    gatesDiscounts: input.gated.length > 0,
    discountsKept: kept && !qualified,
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
  // Read only when a discount can be locked: one needs Qualified, they aren't yet, and they don't keep their discounts.
  const locking = gated.length > 0 && !record.qualifiedAt && !record.discountsKeptAt
  // Both, whichever is picked: a picked discount counts as locked only when it beats the one that isn't.
  const [orderCount, tiers] = await Promise.all([
    locking && (settings?.job_discounts.length ?? 0) > 0
      ? contractorOrderCount(viewer.contractor).catch((err) => {
          console.error('[onboarding] order count', err)
          return null
        })
      : Promise.resolve(null),
    locking && viewer.contractor.pricing_tier_id
      ? listTiers().catch((err) => {
          console.error('[onboarding] tiers', err)
          return []
        })
      : Promise.resolve([]),
  ])
  return buildOnboardingView({
    record,
    video: content.video,
    gated,
    grant: viewer,
    tierId: viewer.contractor.pricing_tier_id,
    orderCount,
    jobLevels: settings?.job_discounts ?? [],
    tiers,
    offerPct: settings?.offer_discount_pct ?? 0,
    // In a demo, staff go through it as the contractor would (onboardingCounts).
    viewAs: !onboardingCounts(viewer),
  })
}

/** A step's number in the list the contractor sees (the video counts only once there is one). */
export function stepNumber(view: Pick<OnboardingView, 'steps'>, key: OnboardingStep): number {
  return view.steps.filter((s) => s.status !== 'optional').findIndex((s) => s.key === key) + 1
}
