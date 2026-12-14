import { cache } from 'react'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { PREVIEW_COMPANY_ID } from '@/lib/contractor/provision'
import type { ContractorViewer } from '@/lib/contractor/viewer'
import { contractorOrderCount } from '@/lib/pricing/order-count'
import { getOnboarding, stepsDone } from './data'
import { allStepsDone, canDoEveryStep, GET_STARTED, openWhileHeld } from './steps'

/**
 * Who is held at Get started. The user, 2026-12-14: getting started "needs to
 * be required to be done before the rest of the view is shown", for new
 * contractors only. While held, every portal page but the few in
 * OPEN_WHILE_HELD (Get started and its practice screens, See your branding,
 * the welcome page, Account and Crazy Curtis) sends them to Get started.
 *
 * Held: someone on a contractor's team whose company isn't Qualified, doesn't
 * keep its discounts (keep.ts), hasn't finished every step, and has never
 * placed a real Crazy Seal order (counted as the portal and its order-count
 * discount count them, contractorOrderCount). Never held:
 * - a company with a real order: it's treated as done (nothing is written);
 * - a person who can't do every step themselves (a Team member whose
 *   switches leave one out): they'd be waiting on someone else, so they use
 *   the pages their switches allow, and Get started says who on their team
 *   can finish it;
 * - View as's stand-in company (an account on no team), and an account on
 *   no team at all;
 * - anyone when something can't be read (065 not applied, a read that
 *   fails): nobody is locked out by an error.
 *
 * Staff in View as see exactly what the contractor sees, so they're held too
 * (the View as banner keeps their way back to the admin), and a "New
 * contractor demo" shows the whole intro, steps, portal flow.
 *
 * Checked in each page's guard (requirePortal / requireAccount), since the
 * portal's layout doesn't run again when someone moves between its pages;
 * the layout also checks it, and shows a held person a menu of only what
 * they can open. Server only.
 */
export const onboardingHold = cache(async (viewer: ContractorViewer): Promise<boolean> => {
  if (viewer.contractor.id === PREVIEW_COMPANY_ID) return false
  if (!canDoEveryStep(viewer)) return false
  try {
    const record = await getOnboarding(viewer.contractor.id)
    if (!record.available || record.qualifiedAt || record.discountsKeptAt) return false
    // Every step done but Qualified didn't save: not held (Get started offers Finish).
    if (allStepsDone(stepsDone(record))) return false
    return (await contractorOrderCount(viewer.contractor)) === 0
  } catch (err) {
    console.error('[onboarding] hold', err)
    return false
  }
})

/** The portal page being asked for (set by src/proxy.ts), or null when it isn't known. */
async function askedPath(): Promise<string | null> {
  return (await headers()).get('x-cs-portal-path')
}

/** For page guards: a held person asking for a page they can't open yet goes to Get started. */
export async function sendHeldToGetStarted(viewer: ContractorViewer): Promise<void> {
  const path = await askedPath()
  // Not known (not a portal page request), or a page they can open: nothing to read.
  if (!path || openWhileHeld(path)) return
  if (await onboardingHold(viewer)) redirect(GET_STARTED)
}
