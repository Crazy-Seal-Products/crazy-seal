'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { logActivity } from '@/lib/contractor/activity'
import { portalAction } from '@/lib/contractor/guard'
import { getViewerState, type ContractorViewer } from '@/lib/contractor/viewer'
import { emailAddress } from '@/lib/forms/input'
import { parseRoofInputs, priceQuote, roofSummary } from '@/lib/pricing/engine'
import { loadPricing } from '@/lib/pricing/load'
import { contractorOrderCount } from '@/lib/pricing/order-count'
import type { ShipTo } from '@/lib/pricing/types'
import { cleanShipTo } from '@/lib/quotes/public'
import { readOnboardingContent } from './content'
import { INTRO_WATCH_SHARE } from './content-shared'
import { discountsUnlocked, QUALIFIED_BY_ONBOARDING, readForQualify, readOnboarding, stepsDone, type OnboardingRecord } from './data'
import { gateDiscounts } from './gate'
import { introApplies, noteIntroStarted, onboardingCounts, readIntroView } from './intro'
import { PRACTICE_ORDER_NUMBER, readPracticeKit, readPracticeOrder, type PracticeKit, type PracticeOrder, type PracticeWarranty } from './practice'
import { allStepsDone, GET_STARTED, nextStep, STEP_INFO, stepOpen, type OnboardingStep } from './steps'

/** Where someone goes once their company is Qualified: their regular portal. */
const PORTAL_HOME = '/portal/'

/**
 * The contractor's onboarding steps (/portal/get-started/). Each one checks
 * the person may do that step's real thing (their role's capability), that
 * the steps before it are done, and records it for the company
 * (contractor_onboarding_steps, 065). Finishing the last one makes the
 * company Qualified, and they go on to their regular portal.
 *
 * Practice is only ever recorded here. It never makes a quote, a Shopify
 * draft or order, a warranty, an email, a text or an upload: the practice
 * quote is priced by the engine and kept as the step's record; the practice
 * order is a number; the practice warranty's photos (optional) stay in the
 * browser (only how many were picked comes here).
 *
 * Staff in View as can open every practice screen to coach a contractor, but
 * nothing they do there counts: steps count only when the contractor does
 * them. Staff mark a contractor Qualified on the contractor's admin page. The
 * one exception is a "New contractor demo" (onboardingCounts): there staff go
 * through it as the new contractor would, all inside the demo.
 */

export type OnboardingResult = { ok: true; message?: string; next?: string; qualified?: boolean } | { ok: false; error: string }

const VIEW_AS =
  'You’re viewing as this contractor, so this practice step wasn’t saved: steps only count when they do them. To mark them Qualified, use Qualified on their admin page.'
const NOT_ON = 'Getting started isn’t switched on yet. Try again later, or ask Crazy Curtis.'
const TRY_AGAIN = 'That didn’t save. Try again in a minute.'

type Begun = { ok: true; viewer: ContractorViewer; record: OnboardingRecord } | { ok: false; error: string }

/** Who may do this step now: the role, not View as (except in a demo), 065 applied, and every step before it done. */
async function begin(step: OnboardingStep): Promise<Begun> {
  const g = await portalAction(STEP_INFO[step].needs)
  if (!g.ok) return g
  if (!onboardingCounts(g.viewer)) return { ok: false, error: VIEW_AS }
  const record = await readOnboarding(g.viewer.contractor.id)
  if (!record.available) return { ok: false, error: NOT_ON }
  const done = stepsDone(record)
  if (!stepOpen(step, done)) {
    const next = nextStep(done)
    return { ok: false, error: next ? `Take the steps in order. First: ${STEP_INFO[next].title.toLowerCase()}.` : 'Take the steps in order.' }
  }
  return { ok: true, viewer: g.viewer, record }
}

function revalidate() {
  revalidatePath('/portal', 'layout')
}

/**
 * Records the step for the company. A step is recorded once (the first time
 * counts), except the practice quote, which keeps the latest one. Then, if
 * every step is done, the company becomes Qualified.
 */
async function finish(b: Extract<Begun, { ok: true }>, step: OnboardingStep, data: Record<string, unknown>, opts: { replace?: boolean } = {}): Promise<{ ok: true; qualified: boolean } | { ok: false; error: string }> {
  const { viewer } = b
  const first = !b.record.steps[step]
  const db = createAdminClient()
  // Practising a done step again keeps who finished it and when; the practice quote keeps its latest answers.
  const { error } = first
    ? await db.from('contractor_onboarding_steps').upsert(
        {
          contractor_id: viewer.contractor.id,
          step,
          completed_at: new Date().toISOString(),
          completed_by: viewer.hasAccount ? viewer.proUserId : null,
          completed_by_name: viewer.name.slice(0, 120),
          data,
        },
        { onConflict: 'contractor_id,step', ignoreDuplicates: true },
      )
    : opts.replace
      ? await db.from('contractor_onboarding_steps').update({ data }).eq('contractor_id', viewer.contractor.id).eq('step', step)
      : { error: null }
  if (error) {
    console.error('[onboarding] step', step, error.message)
    return { ok: false, error: 'That didn’t save. Try again.' }
  }
  if (first) {
    await logActivity(viewer, { entity: 'onboarding', entityId: step, action: 'update', summary: `${viewer.name} finished the getting-started step “${STEP_INFO[step].short}”` })
  }
  const qualified = await qualifyIfDone(viewer)
  revalidate()
  return { ok: true, qualified }
}

/**
 * Makes the company Qualified when every step is done and it isn't yet. True
 * when this call did it. Reads Qualified first, then the steps
 * (readForQualify), and writes only if the company's row hasn't changed since
 * it was read (its updated_at, or still no row): staff taking Qualified away
 * in between (which clears the steps) can never be undone by a member
 * finishing a step at the same moment, and two last steps finishing at once
 * qualify it once.
 */
async function qualifyIfDone(viewer: ContractorViewer): Promise<boolean> {
  let read: Awaited<ReturnType<typeof readForQualify>>
  try {
    read = await readForQualify(viewer.contractor.id)
  } catch (err) {
    console.error('[onboarding] qualify read', err)
    return false
  }
  if (!read.available || read.head?.qualifiedAt || !allStepsDone(read.steps)) return false
  const db = createAdminClient()
  const at = new Date().toISOString()
  const values = { qualified_at: at, qualified_by: QUALIFIED_BY_ONBOARDING, updated_at: at, updated_by: viewer.name.slice(0, 120) }
  // No row when read: add it whole, only if there still isn't one (a row added meanwhile wins, and isn't touched).
  // A row when read: only while it's exactly as read, and not Qualified.
  let wrote: { data: unknown[] | null; error: { message: string } | null }
  if (read.head) {
    let q = db.from('contractor_onboarding').update(values).eq('contractor_id', viewer.contractor.id).is('qualified_at', null)
    q = read.head.updatedAt ? q.eq('updated_at', read.head.updatedAt) : q.is('updated_at', null)
    wrote = await q.select('contractor_id')
  } else {
    wrote = await db.from('contractor_onboarding').upsert({ contractor_id: viewer.contractor.id, ...values }, { onConflict: 'contractor_id', ignoreDuplicates: true }).select('contractor_id')
  }
  const { data, error } = wrote
  if (error) {
    console.error('[onboarding] qualify', error.message)
    return false
  }
  // Nothing written: the row changed since it was read (staff, or another last step). Finish tries again.
  if (!data?.length) return false
  await logActivity(viewer, { entity: 'onboarding', entityId: 'qualified', action: 'update', summary: `${viewer.name} finished getting started: ${viewer.contractorName} is a Qualified Crazy Seal contractor` })
  return true
}

const done = (r: { ok: true; qualified: boolean }, message: string, next: string): OnboardingResult => ({
  ok: true,
  qualified: r.qualified,
  message: r.qualified ? 'You’re Qualified!' : message,
  // Qualified: on to their regular portal.
  next: r.qualified ? PORTAL_HOME : next,
})

/** The step done by tapping a button: See your branding (the customer page), the last step. */
export async function confirmOnboardingStep(step: unknown): Promise<OnboardingResult> {
  if (step !== 'page') return { ok: false, error: 'That step isn’t done this way.' }
  const b = await begin(step)
  if (!b.ok) return b
  const r = await finish(b, step, {})
  if (!r.ok) return r
  return done(r, 'Done', GET_STARTED)
}

// ─── The welcome video (src/lib/onboarding/intro.ts) ───

/** The fastest a player plays: the quarter can't be played in less real time than this allows. */
const FASTEST = 2
/** Slack for clocks and the network, in seconds. */
const SLACK = 3

export type IntroResult = { ok: true; message: string } | { ok: false; error: string; retryIn?: number }

/** Notes when this person started the welcome video (the first time counts). Never in View as, except in a demo. Not ok: try again. */
export async function startIntroVideo(): Promise<{ ok: boolean }> {
  const state = await getViewerState()
  // Nothing to note for anyone else: done, not to be tried again.
  if (state.status !== 'ok') return { ok: true }
  return { ok: await noteIntroStarted(state.viewer) }
}

/**
 * Saves that this person got through the welcome video: they played at
 * least a quarter of it (INTRO_WATCH_SHARE; `watched` seconds, counted by
 * the player from what was actually played, so skipping ahead doesn't
 * count), or their phone couldn't play it (`couldNotPlay`: let through, not
 * held back). Watching it also
 * checks the quarter against the length saved with the video, and that enough
 * real time has passed since they started it. It's the introduction, not a
 * getting-started step: it saves for this person only.
 */
export async function finishIntroVideo(input: { watched?: unknown; url?: unknown; couldNotPlay?: unknown } | null): Promise<IntroResult> {
  const state = await getViewerState()
  if (state.status === 'signed_out') return { ok: false, error: 'Your session ended. Sign in again.' }
  if (state.status !== 'ok') return { ok: true, message: 'Nothing to save' }
  const viewer = state.viewer
  if (!onboardingCounts(viewer)) return { ok: false, error: 'You’re viewing as this contractor, so this wasn’t saved: they watch it themselves.' }
  if (!introApplies(viewer)) return { ok: true, message: 'Nothing to save' }
  const content = await readOnboardingContent()
  if (content.failed) return { ok: false, error: TRY_AGAIN }
  const video = content.video
  if (!video) return { ok: true, message: 'There’s no welcome video yet' }

  // Staff swapped the video while they watched the old one: their quarter was of a different video.
  if (typeof input?.url === 'string' && input.url !== video.url) return { ok: false, error: 'The welcome video was just changed. Reload this page to watch the new one.' }
  const couldNotPlay = input?.couldNotPlay === true
  // The quarter is of the length saved with the video, never the length a caller sends.
  const duration = video.duration
  const watched = typeof input?.watched === 'number' && Number.isFinite(input.watched) ? Math.max(0, input.watched) : 0
  if (!couldNotPlay && watched < duration * INTRO_WATCH_SHARE - 0.5) return { ok: false, error: 'Watch at least a quarter of the video first.' }

  const view = await readIntroView(viewer.proUserId)
  if (view.failed) return { ok: false, error: TRY_AGAIN }
  // Before 070 there's nowhere to keep it (and nobody is sent to the welcome page): nothing to save.
  // Saved once; someone let through because their phone couldn't play it is saved again when they do watch it.
  if (view.available && (!view.doneAt || (view.outcome === 'could_not_play' && !couldNotPlay))) {
    if (!couldNotPlay) {
      const least = (duration * INTRO_WATCH_SHARE) / FASTEST - SLACK
      if (!view.startedAt) {
        // Couldn't even note the start: say so, rather than "keep watching" for ever.
        if (!(await noteIntroStarted(viewer))) return { ok: false, error: TRY_AGAIN }
        return { ok: false, error: 'Keep watching a little longer.', retryIn: Math.max(1, Math.ceil(least)) }
      }
      const elapsed = (Date.now() - Date.parse(view.startedAt)) / 1000
      if (elapsed < least) return { ok: false, error: 'Keep watching a little longer.', retryIn: Math.max(1, Math.ceil(least - elapsed)) }
    }
    // Only the columns it sets: an existing row keeps when they started.
    const { error } = await createAdminClient()
      .from('contractor_intro_views')
      .upsert(
        {
          pro_user_id: viewer.proUserId,
          contractor_id: viewer.contractor.id,
          done_at: new Date().toISOString(),
          outcome: couldNotPlay ? 'could_not_play' : 'watched',
          watched_seconds: couldNotPlay ? null : Math.round(watched * 10) / 10,
          video_url: video.url,
        },
        { onConflict: 'pro_user_id' },
      )
    if (error) {
      console.error('[intro] save', error.message)
      return { ok: false, error: TRY_AGAIN }
    }
  }
  revalidate()
  if (couldNotPlay) return { ok: true, message: 'Carry on. You can watch it later on Training.' }
  return { ok: true, message: 'Saved' }
}

/** The engine's price for the practice quote: the contractor's own price, through the onboarding gate, as a real quote is priced. */
async function practicePrice(viewer: ContractorViewer, inputs: ReturnType<typeof parseRoofInputs>, shipTo: ShipTo | null) {
  if ('error' in inputs) throw new Error(inputs.error)
  const c = viewer.contractor
  const [ctx, orderCount, unlocked] = await Promise.all([loadPricing(), contractorOrderCount(c).catch(() => null), discountsUnlocked(c.id)])
  const own = gateDiscounts({ contractorTierId: c.pricing_tier_id, orderCount }, { gated: ctx.settings.qualified_discounts, unlocked, jobLevels: ctx.settings.job_discounts, tiers: ctx.tiers, offerPct: ctx.settings.offer_discount_pct })
  return priceQuote({
    inputs,
    catalog: ctx.catalog,
    prices: ctx.prices,
    priceList: ctx.settings.price_list,
    settings: ctx.settings,
    tiers: ctx.tiers,
    audience: 'contractor',
    contractorTierId: own.contractorTierId,
    orderCount: own.orderCount,
    paymentTerms: c.payment_terms,
    buyer: { phone: 'on file', shipTo },
  })
}

/**
 * Saves the practice quote (step 1, Build a quote): the quote builder's
 * answers, priced by the engine. Nothing goes into Quotes, nothing is
 * emailed, nothing goes to Shopify.
 */
export async function savePracticeKit(input: { inputs?: unknown; shipTo?: unknown; notes?: unknown; projectId?: unknown } | null): Promise<OnboardingResult> {
  const b = await begin('quote')
  if (!b.ok) return b
  const inputs = parseRoofInputs(input?.inputs)
  if ('error' in inputs) return { ok: false, error: inputs.error }
  const shipTo = cleanShipTo(input?.shipTo)
  if (shipTo?.zip && !/^\d{5}(-\d{4})?$/.test(shipTo.zip)) return { ok: false, error: 'The ship-to ZIP needs 5 digits.' }
  let r: Awaited<ReturnType<typeof practicePrice>>
  try {
    r = await practicePrice(b.viewer, inputs, shipTo)
  } catch (err) {
    console.error('[onboarding] practice price', err)
    return { ok: false, error: 'Prices aren’t available right now. Try again in a minute.' }
  }
  if (!r.lines.length) return { ok: false, error: 'We couldn’t price materials for this roof. Try another size.' }
  const kit: PracticeKit = {
    inputs,
    shipTo,
    summary: roofSummary(inputs),
    lines: r.lines.map((l) => ({
      title: l.product_title,
      size: l.variant_title,
      quantity: l.quantity,
      unitFull: l.unit_full,
      unitPrice: l.unit_price,
      lineTotal: l.line_total,
      image: l.image ?? null,
      detail: l.detail ?? '',
    })),
    subtotalFull: r.subtotal_full,
    discountPct: r.discount_pct,
    discountTotal: r.discount_total,
    discountName: r.tier_name,
    shipping: r.shipping,
    shippingTotal: r.shipping_total,
    total: r.total,
    basis: r.basis.label,
    pricedAt: new Date().toISOString(),
  }
  const saved = await finish(b, 'quote', kit as unknown as Record<string, unknown>, { replace: true })
  if (!saved.ok) return saved
  // A practice order placed before stays the order of this quote.
  if (b.record.steps.order) {
    const order: PracticeOrder = { number: PRACTICE_ORDER_NUMBER, total: kit.total, summary: kit.summary }
    const { error } = await createAdminClient().from('contractor_onboarding_steps').update({ data: order }).eq('contractor_id', b.viewer.contractor.id).eq('step', 'order')
    if (error) console.error('[onboarding] practice order total', error.message)
  }
  return done(saved, 'Practice quote saved', STEP_INFO.order.href)
}

/** Places the practice order for the practice quote. Pretend: nothing is charged, shipped or sent to Shopify. */
export async function placePracticeOrder(): Promise<OnboardingResult> {
  const b = await begin('order')
  if (!b.ok) return b
  const kit = readPracticeKit(b.record.steps.quote?.data)
  if (!kit) return { ok: false, error: 'Build your practice quote first.' }
  const order: PracticeOrder = { number: PRACTICE_ORDER_NUMBER, total: kit.total, summary: kit.summary }
  const r = await finish(b, 'order', order as unknown as Record<string, unknown>)
  if (!r.ok) return r
  return done(r, 'Practice order placed', STEP_INFO.order.href)
}

/**
 * The practice warranty: the real form's required answers, checked as the
 * real route checks them, for the practice order. Photos are optional here
 * (the user, 2026-12-14: "they might not have photos to begin with"); the
 * real form still needs a before and an after. Photos never leave the
 * browser; only how many were picked comes here. The owner's name and email
 * aren't kept.
 */
export async function registerPracticeWarranty(input: Record<string, unknown> | null): Promise<OnboardingResult> {
  const b = await begin('warranty')
  if (!b.ok) return b
  const order = readPracticeOrder(b.record.steps.order?.data)
  if (!order) return { ok: false, error: 'Place your practice order first.' }
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
  const name = text(input?.name, 120)
  const email = emailAddress(input?.email)
  const orderNumber = text(input?.order_number, 40).replace(/^#/, '')
  const count = (v: unknown) => (Number.isFinite(Number(v)) ? Math.min(50, Math.max(0, Math.floor(Number(v)))) : 0)
  const before = count(input?.before_photos)
  const after = count(input?.after_photos)
  const rating = Number(input?.rating)
  if (!name || !email) return { ok: false, error: 'Add the owner’s name and a valid email.' }
  if (!orderNumber) return { ok: false, error: 'Pick the order this job’s Crazy Seal came from.' }
  if (orderNumber !== order.number) return { ok: false, error: `Pick your practice order, ${order.number}.` }
  if (!(Number.isInteger(rating) && rating >= 1 && rating <= 5)) return { ok: false, error: 'Rate this Crazy Seal job.' }
  if (input?.warranty_consent !== true) return { ok: false, error: 'Tick the warranty agreement.' }
  const warranty: PracticeWarranty = {
    orderNumber,
    projectType: text(input?.project_type, 40) || null,
    before,
    after,
    rating,
  }
  const r = await finish(b, 'warranty', warranty as unknown as Record<string, unknown>)
  if (!r.ok) return r
  // Finishing it makes the company Qualified (r.qualified) when See your branding was done before.
  return done(r, 'Practice warranty registered', STEP_INFO.page.href)
}

/**
 * Every step is done but Qualified didn't save (a write that failed after the
 * last step): tries again. Not in View as, except in a demo.
 */
export async function finishOnboarding(): Promise<OnboardingResult> {
  const g = await portalAction('dashboard.view')
  if (!g.ok) return g
  if (!onboardingCounts(g.viewer)) return { ok: false, error: VIEW_AS }
  const record = await readOnboarding(g.viewer.contractor.id)
  if (!record.available) return { ok: false, error: NOT_ON }
  if (record.qualifiedAt) return { ok: true, qualified: false, message: 'Already Qualified', next: PORTAL_HOME }
  if (!allStepsDone(stepsDone(record))) return { ok: false, error: 'Some steps aren’t done yet. Open Get started to see which.' }
  const qualified = await qualifyIfDone(g.viewer)
  revalidate()
  return qualified ? { ok: true, qualified: true, message: 'You’re Qualified!', next: PORTAL_HOME } : { ok: false, error: 'That didn’t save. Try again in a minute, or ask Crazy Curtis.' }
}
