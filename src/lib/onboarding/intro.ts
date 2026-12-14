import { createAdminClient } from '@/lib/supabase/admin'
import { PREVIEW_COMPANY_ID } from '@/lib/contractor/provision'
import type { ContractorViewer } from '@/lib/contractor/viewer'
import { safePortalNext } from '@/lib/contractor/next-path'
import { getOnboardingContent } from './content'
import { readOnboarding } from './data'
import { GET_STARTED } from './steps'

/**
 * The portal's welcome page (/portal/welcome/): before the rest of the
 * portal opens, each person on a contractor's team plays at least half the
 * welcome video, once. The user, 2026-12-14: an introductory page "that
 * forces the watcher to at least watch half the video before they can move
 * on", saved so they aren't asked again, and the only introduction the
 * simple portal gives (the menu tour is for View all).
 *
 * Saved per person (contractor_intro_views, 070), so it stays with them when
 * their account moves company. Watching it also finishes the company's
 * "watch the welcome video" step of getting started.
 *
 * Nobody is held back by something going wrong: no video yet, the table not
 * there yet (before 070), or a read that fails all let them straight in; a
 * phone that can't play the file lets them carry on. Staff in View as of a
 * real contractor are never sent here (they can open it to see it; nothing is
 * saved); in a demo they are, as a new contractor would be. Server only.
 */

export const WELCOME = '/portal/welcome/'

export type IntroOutcome = 'watched' | 'could_not_play'

export interface IntroView {
  /** False before 070. */
  available: boolean
  startedAt: string | null
  doneAt: string | null
  outcome: IntroOutcome | null
  /** The read failed (not "missing"): let them in, don't guess. */
  failed?: boolean
}

const NOTHING = { startedAt: null, doneAt: null, outcome: null } as const

/** PostgREST / Postgres saying the table or a column isn't there. */
export const introMissing = (error: { code?: string } | null) => ['42P01', 'PGRST205', '42703', 'PGRST204'].includes(error?.code ?? '')

let warned = false
function warnMissing() {
  if (warned) return
  warned = true
  console.warn('[intro] contractor_intro_views is not there yet (migration 070): nobody is sent to the welcome page')
}

export async function readIntroView(proUserId: string): Promise<IntroView> {
  const { data, error } = await createAdminClient()
    .from('contractor_intro_views')
    .select('started_at, done_at, outcome')
    .eq('pro_user_id', proUserId)
    .maybeSingle<{ started_at: string | null; done_at: string | null; outcome: string | null }>()
  if (introMissing(error)) {
    warnMissing()
    return { available: false, ...NOTHING }
  }
  if (error) {
    console.error('[intro] read', error.message)
    return { available: true, ...NOTHING, failed: true }
  }
  const outcome = data?.outcome === 'watched' || data?.outcome === 'could_not_play' ? data.outcome : null
  return { available: true, startedAt: data?.started_at ?? null, doneAt: data?.done_at ?? null, outcome }
}

/**
 * A demo company or login: View as's "New contractor demo" (wave2/11), made
 * so staff can walk through the portal from a contractor's very first day.
 * The same marks as isDemoContractor and isDemoEmail in
 * src/lib/contractor/demo.ts on that branch: an import_key starting 'demo:',
 * or a login on the never-deliverable ".invalid" domain. Use those once the
 * branches are merged.
 */
export function isDemoViewer(viewer: ContractorViewer): boolean {
  const key = (viewer.contractor as { import_key?: string | null }).import_key
  const email = String(viewer.email ?? '').trim().toLowerCase()
  return Boolean(key?.startsWith('demo:')) || email.endsWith('.invalid')
}

/**
 * Whether what this viewer does in onboarding counts: the contractor
 * themself, or anyone in a demo. Staff in View as of a real contractor never
 * count. In a demo they go through it as the contractor would (the welcome
 * page, the practice steps, Qualified), because it all stays inside the
 * demo, which the next demo deletes. Nothing in onboarding emails, notifies
 * staff or touches Shopify.
 */
export function onboardingCounts(viewer: ContractorViewer): boolean {
  return !viewer.viewAs || isDemoViewer(viewer)
}

/** Whom the welcome page is for: someone on a contractor's team, signed in as themselves, or in a demo. */
export function introApplies(viewer: ContractorViewer): boolean {
  return onboardingCounts(viewer) && viewer.hasAccount && viewer.contractor.id !== PREVIEW_COMPANY_ID
}

/** Whether to send this person to the welcome page before the rest of the portal. Anything unknown lets them in. */
export async function needsWelcome(viewer: ContractorViewer): Promise<boolean> {
  if (!introApplies(viewer)) return false
  try {
    const content = await getOnboardingContent()
    // A video is only used with its length (normalizeIntroVideo), so the half can always be reached.
    if (!content.video?.duration) return false
    const view = await readIntroView(viewer.proUserId)
    return view.available && !view.failed && !view.doneAt
  } catch (err) {
    console.error('[intro] check', err)
    return false
  }
}

/** The welcome page's address, keeping the page they asked for (a link from an email) to go on to afterwards. */
export function welcomeFor(asked: string | null): string {
  const next = safePortalNext(asked)
  return next && next !== '/portal/' && !next.startsWith(WELCOME) ? `${WELCOME}?next=${encodeURIComponent(next)}` : WELCOME
}

/**
 * Where Continue goes: the page they asked for, else getting started while
 * the company isn't Qualified (it starts with this video), else the home page.
 */
export async function afterWelcome(viewer: ContractorViewer, asked: unknown): Promise<string> {
  const next = safePortalNext(asked)
  if (next && next !== '/portal/' && !next.startsWith(WELCOME)) return next
  try {
    const record = await readOnboarding(viewer.contractor.id)
    return record.available && !record.qualifiedAt ? GET_STARTED : '/portal/'
  } catch {
    return '/portal/'
  }
}

/**
 * Notes when they first started the video (once; the first time stays). False
 * only when the write failed, so the caller can try again; nothing to note
 * (View as, before 070) is true.
 */
export async function noteIntroStarted(viewer: ContractorViewer): Promise<boolean> {
  if (!introApplies(viewer)) return true
  const { error } = await createAdminClient()
    .from('contractor_intro_views')
    .upsert({ pro_user_id: viewer.proUserId, contractor_id: viewer.contractor.id, started_at: new Date().toISOString() }, { onConflict: 'pro_user_id', ignoreDuplicates: true })
  if (!error || introMissing(error)) return true
  console.error('[intro] start', error.message)
  return false
}
