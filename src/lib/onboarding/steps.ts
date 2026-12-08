import type { Capability } from '@/lib/contractor/roles'

/**
 * Contractor onboarding (/portal/get-started/): the steps a contractor works
 * through, in order, to become a Qualified Crazy Seal contractor. The order is
 * Jordan's from the 2026-12-08 meeting: the welcome video, marketing for
 * social media, their customer-facing page, then build a quote, order it and
 * file the warranty, and a few questions (docs/meetings/contractor-core-actions.md).
 *
 * The kit, order and warranty are practice: they open the real screens, but
 * nothing real is made (src/lib/onboarding/actions.ts). Progress belongs to
 * the company (contractor_onboarding_steps, 065): any active member whose role
 * can do a step can finish it. Plain module: the portal's client components
 * use it too.
 */

export const ONBOARDING_STEPS = ['video', 'marketing', 'page', 'quote', 'order', 'warranty', 'quiz'] as const
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number]

export function isOnboardingStep(value: unknown): value is OnboardingStep {
  return typeof value === 'string' && (ONBOARDING_STEPS as readonly string[]).includes(value)
}

/** The onboarding area of the portal. */
export const GET_STARTED = '/portal/get-started/'

export interface StepInfo {
  /** "Build a practice kit" */
  title: string
  /** "Practice kit", for small spaces */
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
  video: {
    title: 'Watch the welcome video',
    short: 'Welcome video',
    what: 'A short video on how you make money with Crazy Seal, and how this portal helps you do it.',
    done: 'Play the video, then tap “I watched it”.',
    minutes: 3,
    href: `${GET_STARTED}#welcome-video`,
    needs: 'training.view',
  },
  marketing: {
    title: 'Find your marketing',
    short: 'Your marketing',
    what: 'Posts for social media, brochures and videos you can use to sell Crazy Seal.',
    done: 'Open your marketing, look around, then tap Done at the top of that page.',
    minutes: 2,
    href: '/portal/resources/?practice=1',
    needs: 'resources.view',
  },
  page: {
    title: 'Check your customer page',
    short: 'Your customer page',
    what: 'Your page on the Crazy Seal website, and the proposal your customers get from you.',
    done: 'Open it, check your name and phone number, then tap Done at the top of that page.',
    minutes: 2,
    href: '/portal/customer-view/?practice=1',
    needs: 'catalog.view',
  },
  quote: {
    title: 'Build a practice kit',
    short: 'Practice kit',
    what: 'Price the Crazy Seal materials for a roof in the quote builder.',
    done: 'Answer the roof questions, then tap Save quote. It’s kept as practice, not as a real quote.',
    minutes: 3,
    href: `${GET_STARTED}quote/`,
    needs: 'quotes.create',
  },
  order: {
    title: 'Place a practice order',
    short: 'Practice order',
    what: 'Order the kit you just built. It’s pretend: nothing is charged or shipped.',
    done: 'Tap Place practice order.',
    minutes: 1,
    href: `${GET_STARTED}order/`,
    needs: 'orders.create',
  },
  warranty: {
    title: 'Register a practice warranty',
    short: 'Practice warranty',
    what: 'Fill in the warranty form for your practice order, with before and after photos.',
    done: 'Fill in each step, add a before and an after photo, then tap Register this warranty.',
    minutes: 3,
    href: `${GET_STARTED}warranty/`,
    needs: 'warranties.edit',
  },
  quiz: {
    title: 'Take the quick quiz',
    short: 'Quick quiz',
    what: 'A few questions on what you just did.',
    done: 'Get every answer right. You can try as many times as you like.',
    minutes: 2,
    href: `${GET_STARTED}quiz/`,
    needs: 'training.view',
  },
}

/** Who finished a step, and when. */
export interface StepDone {
  at: string
  byName: string | null
}

export type StepsDone = Partial<Record<OnboardingStep, StepDone>>

/** The steps a contractor must finish, in order. The video counts only once staff have added one. */
export function requiredSteps(hasVideo: boolean): OnboardingStep[] {
  return ONBOARDING_STEPS.filter((s) => s !== 'video' || hasVideo)
}

/** The first required step that isn't done, or null when they're all done. */
export function nextStep(done: StepsDone, hasVideo: boolean): OnboardingStep | null {
  return requiredSteps(hasVideo).find((s) => !done[s]) ?? null
}

/** Whether a step can be done now: every required step before it is done. Steps are done in order. */
export function stepOpen(step: OnboardingStep, done: StepsDone, hasVideo: boolean): boolean {
  const steps = requiredSteps(hasVideo)
  const at = steps.indexOf(step)
  if (at < 0) return step === 'video'
  return steps.slice(0, at).every((s) => Boolean(done[s]))
}

export function onboardingProgress(done: StepsDone, hasVideo: boolean): { done: number; total: number; minutesLeft: number } {
  const steps = requiredSteps(hasVideo)
  const left = steps.filter((s) => !done[s])
  return { done: steps.length - left.length, total: steps.length, minutesLeft: left.reduce((n, s) => n + STEP_INFO[s].minutes, 0) }
}

export function allStepsDone(done: StepsDone, hasVideo: boolean): boolean {
  return nextStep(done, hasVideo) === null
}

/** "the practice kit": a step's name inside a sentence. */
export function stepPhrase(step: OnboardingStep): string {
  const s = STEP_INFO[step].short
  return s.startsWith('Your ') ? `${s.charAt(0).toLowerCase()}${s.slice(1)}` : `the ${s.charAt(0).toLowerCase()}${s.slice(1)}`
}
