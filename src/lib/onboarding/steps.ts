import { can, type Capability, type Grant } from '@/lib/contractor/roles'

/**
 * Contractor onboarding (/portal/get-started/): the steps a contractor works
 * through, in order, to become a Qualified Crazy Seal contractor. The order is
 * the user's of 2026-12-14: build a quote, place a practice order, register a
 * practice warranty, then see your branding (the customer page, moved to the
 * end). The welcome video isn't a step any more: it's the introduction, on
 * its own page before Get started (src/lib/onboarding/intro.ts), watched once
 * by each person. No marketing step and no quiz: they learn by doing each
 * thing. Finishing the last step makes the company Qualified. A done row for
 * a step no longer listed (an old "video", "marketing" or "quiz") is ignored.
 *
 * The quote, order and warranty are practice: they open the real screens, but
 * nothing real is made (src/lib/onboarding/actions.ts). Progress belongs to
 * the company (contractor_onboarding_steps, 065): any active member whose role
 * can do a step can finish it. A company part-way through keeps what it did:
 * a step done before still counts, wherever it now sits in the list.
 *
 * New contractors are held at Get started until every step is done
 * (src/lib/onboarding/hold.ts); OPEN_WHILE_HELD is what they can still open.
 * Plain module: the portal's client components use it too.
 */

export const ONBOARDING_STEPS = ['quote', 'order', 'warranty', 'page'] as const
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number]

export function isOnboardingStep(value: unknown): value is OnboardingStep {
  return typeof value === 'string' && (ONBOARDING_STEPS as readonly string[]).includes(value)
}

/** The onboarding area of the portal. */
export const GET_STARTED = '/portal/get-started/'

export interface StepInfo {
  /** "Build a quote" */
  title: string
  /** "Practice quote", for small spaces */
  short: string
  /** One plain line on what they do. */
  what: string
  /** What counts as done. */
  done: string
  minutes: number
  /** Where the step happens. */
  href: string
  /** The role capability the step's real screen needs. */
  needs: Capability
}

export const STEP_INFO: Record<OnboardingStep, StepInfo> = {
  quote: {
    title: 'Build a quote',
    short: 'Practice quote',
    what: 'Price the Crazy Seal materials for a roof in the quote builder.',
    done: 'Answer the roof questions, then tap Save quote. It’s kept as practice, not as a real quote.',
    minutes: 3,
    href: `${GET_STARTED}quote/`,
    needs: 'quotes.create',
  },
  order: {
    title: 'Place a practice order',
    short: 'Practice order',
    what: 'Order the quote you just built. It’s pretend: nothing is charged or shipped.',
    done: 'Tap Place practice order.',
    minutes: 1,
    href: `${GET_STARTED}order/`,
    needs: 'orders.create',
  },
  warranty: {
    title: 'Register a practice warranty',
    short: 'Practice warranty',
    what: 'Fill in the warranty form for your practice order. Photos are optional here.',
    done: 'Fill in each step, then tap Register this warranty.',
    minutes: 3,
    href: `${GET_STARTED}warranty/`,
    needs: 'warranties.edit',
  },
  page: {
    title: 'See your branding',
    short: 'Your branding',
    what: 'Your page on the Crazy Seal website, and the proposal your customers get from you, with your name and logo.',
    done: 'Look it over, then tap Done at the top of that page.',
    minutes: 2,
    href: '/portal/customer-view/?practice=1',
    needs: 'catalog.view',
  },
}

/** Who finished a step, and when. */
export interface StepDone {
  at: string
  byName: string | null
}

export type StepsDone = Partial<Record<OnboardingStep, StepDone>>

/** The steps a contractor must finish, in order. */
export function requiredSteps(): OnboardingStep[] {
  return [...ONBOARDING_STEPS]
}

/** The first step that isn't done, or null when they're all done. */
export function nextStep(done: StepsDone): OnboardingStep | null {
  return ONBOARDING_STEPS.find((s) => !done[s]) ?? null
}

/**
 * Whether a step can be done now: it's done already (practising it again), or
 * every step before it is done. Steps are done in order.
 */
export function stepOpen(step: OnboardingStep, done: StepsDone): boolean {
  const at = ONBOARDING_STEPS.indexOf(step)
  if (at < 0) return false
  return Boolean(done[step]) || ONBOARDING_STEPS.slice(0, at).every((s) => Boolean(done[s]))
}

export function onboardingProgress(done: StepsDone): { done: number; total: number; minutesLeft: number } {
  const left = ONBOARDING_STEPS.filter((s) => !done[s])
  return { done: ONBOARDING_STEPS.length - left.length, total: ONBOARDING_STEPS.length, minutesLeft: left.reduce((n, s) => n + STEP_INFO[s].minutes, 0) }
}

export function allStepsDone(done: StepsDone): boolean {
  return nextStep(done) === null
}

/** Whether this person (their whole grant: a Team member's switches count) can do every step themselves. */
export function canDoEveryStep(who: Grant): boolean {
  return ONBOARDING_STEPS.every((s) => can(who, STEP_INFO[s].needs))
}

/**
 * What someone held at Get started can still open: Get started and its
 * practice screens, the "See your branding" screen, the welcome page,
 * Account (password, sign out) and Crazy Curtis (the Support page). The
 * corner Curtis button is on every page, so it's there too.
 */
export const OPEN_WHILE_HELD = [GET_STARTED, '/portal/customer-view/', '/portal/welcome/', '/portal/account/', '/portal/support/'] as const

/** Whether a portal address (a path, maybe with ?query) is one a held contractor can open. */
export function openWhileHeld(path: string | null | undefined): boolean {
  if (!path) return false
  let p = path.split(/[?#]/)[0] ?? ''
  if (!p.endsWith('/')) p = `${p}/`
  // "/portal/get-started/../orders/" isn't Get started.
  if (p.includes('/../') || p.includes('/./') || p.includes('//')) return false
  return OPEN_WHILE_HELD.some((base) => p === base || p.startsWith(base))
}
