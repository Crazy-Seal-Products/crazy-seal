import { PREVIEW_COMPANY_ID } from '@/lib/contractor/provision'
import { can, type Grant } from '@/lib/contractor/roles'
import type { ContractorViewer } from '@/lib/contractor/viewer'
import { contractorOrderCount } from '@/lib/pricing/order-count'
import type { JobDiscount } from '@/lib/pricing/price-list-2027'
import { getPricingSettings } from '@/lib/pricing/settings'
import { listTiers } from '@/lib/pricing/tiers'
import { listTeam, memberName } from '@/lib/contractor/team-data'
import { getOnboardingContent } from './content'
import { getOnboarding, QUALIFIED_BY_ONBOARDING, stepsDone, type OnboardingRecord } from './data'
import { gateDiscounts, type GatedDiscount, type GateOptions } from './gate'
import { onboardingHold } from './hold'
import { onboardingCounts } from './intro'
import { nextStep, ONBOARDING_STEPS, onboardingProgress, STEP_INFO, type OnboardingStep } from './steps'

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
  /** done; next (the one to do now); later (after the steps before it). */
  status: 'done' | 'next' | 'later'
  doneAt: string | null
  doneBy: string | null
  /** This person's role can do the step's real thing (a sales rep can't place orders). */
  canDo: boolean
  /** When they can't: who on their team can (names, at most three), so they know whom to ask. */
  whoCan: string[]
}

export interface OnboardingView {
  /** False before 065: the portal says getting started isn't switched on yet. */
  available: boolean
  qualifiedAt: string | null
  /** Marked Qualified by Crazy Seal staff rather than by finishing. */
  qualifiedByStaff: boolean
  /** A welcome video is saved (the introduction on /portal/welcome/, before Get started; not a step). */
  hasVideo: boolean
  /** A new contractor held at Get started until every step is done (hold.ts): the rest of the portal waits. */
  held: boolean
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
  hasVideo: boolean
  held?: boolean
  /** For each step this person can't do: who on their team can. */
  whoCan?: Partial<Record<OnboardingStep, string[]>>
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
  const done = stepsDone(input.record)
  const next = nextStep(done)
  const qualified = Boolean(input.record.qualifiedAt)
  const kept = Boolean(input.record.discountsKeptAt)
  const steps = ONBOARDING_STEPS.map((key): OnboardingStepView => {
    const info = STEP_INFO[key]
    const row = input.record.steps[key]
    const status = row ? 'done' : key === next ? 'next' : 'later'
    const canDo = can(input.grant, info.needs)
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
      canDo,
      whoCan: canDo ? [] : (input.whoCan?.[key] ?? []).slice(0, 3),
    }
  })
  return {
    available: input.record.available,
    qualifiedAt: input.record.qualifiedAt,
    qualifiedByStaff: qualified && input.record.qualifiedBy !== QUALIFIED_BY_ONBOARDING,
    hasVideo: input.hasVideo,
    held: Boolean(input.held),
    steps,
    next,
    progress: onboardingProgress(done),
    locked: gateDiscounts({ contractorTierId: input.tierId, orderCount: input.orderCount }, { gated: input.gated, unlocked: qualified || kept, jobLevels: input.jobLevels, tiers: input.tiers, offerPct: input.offerPct }).locked,
    gatesDiscounts: input.gated.length > 0,
    discountsKept: kept && !qualified,
    viewAs: input.viewAs,
  }
}

/**
 * For each step this person can't do, the active people on their team who
 * can (their whole grant: a Team member's switches count). Empty when they
 * can do every step, or the team can't be read.
 */
async function teammatesWhoCan(viewer: ContractorViewer): Promise<Partial<Record<OnboardingStep, string[]>>> {
  const missing = ONBOARDING_STEPS.filter((s) => !can(viewer, STEP_INFO[s].needs))
  if (!missing.length) return {}
  try {
    const team = (await listTeam(viewer.contractor.id)).filter((m) => m.status === 'active' && m.pro_user_id !== viewer.proUserId)
    return Object.fromEntries(missing.map((s) => [s, team.filter((m) => can(m, STEP_INFO[s].needs)).map((m) => memberName(m))]))
  } catch (err) {
    console.error('[onboarding] team', err)
    return {}
  }
}

/** The view for the person looking at their company's portal. View as's stand-in company (an account on no team) has none. */
export async function loadOnboardingView(viewer: ContractorViewer): Promise<OnboardingView> {
  const standIn = viewer.contractor.id === PREVIEW_COMPANY_ID
  const [record, content, settings, held, whoCan] = await Promise.all([
    standIn ? Promise.resolve({ ...EMPTY_RECORD }) : getOnboarding(viewer.contractor.id),
    getOnboardingContent(),
    getPricingSettings().catch((err) => {
      console.error('[onboarding] pricing settings', err)
      return null
    }),
    onboardingHold(viewer),
    standIn ? Promise.resolve({}) : teammatesWhoCan(viewer),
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
    hasVideo: Boolean(content.video),
    held,
    whoCan,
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

/** A step's number in the list the contractor sees. */
export function stepNumber(view: Pick<OnboardingView, 'steps'>, key: OnboardingStep): number {
  return view.steps.findIndex((s) => s.key === key) + 1
}
