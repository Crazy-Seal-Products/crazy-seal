'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { logActivity } from '@/lib/contractor/activity'
import { portalAction } from '@/lib/contractor/guard'
import type { ContractorViewer } from '@/lib/contractor/viewer'
import { emailAddress } from '@/lib/forms/input'
import { parseRoofInputs, priceQuote, roofSummary } from '@/lib/pricing/engine'
import { loadPricing } from '@/lib/pricing/load'
import { contractorOrderCount } from '@/lib/pricing/order-count'
import type { ShipTo } from '@/lib/pricing/types'
import { cleanShipTo } from '@/lib/quotes/public'
import { checkQuiz } from './content-shared'
import { onboardingQuiz, readOnboardingContent, type OnboardingContent } from './content'
import { contractorQualified, QUALIFIED_BY_ONBOARDING, readOnboarding, stepsDone, type OnboardingRecord } from './data'
import { gateDiscounts } from './gate'
import { PRACTICE_ORDER_NUMBER, readPracticeKit, readPracticeOrder, type PracticeKit, type PracticeOrder, type PracticeWarranty } from './practice'
import { allStepsDone, GET_STARTED, nextStep, STEP_INFO, stepOpen, type OnboardingStep } from './steps'

/**
 * The contractor's onboarding steps (/portal/get-started/). Each one checks
 * the person may do that step's real thing (their role's capability), that
 * the steps before it are done, and records it for the company
 * (contractor_onboarding_steps, 065). Finishing the last one makes the
 * company Qualified.
 *
 * Practice is only ever recorded here. It never makes a quote, a Shopify
 * draft or order, a warranty, an email, a text or an upload: the practice kit
 * is priced by the engine and kept as the step's record; the practice order
 * is a number; the practice warranty's photos stay in the browser (only how
 * many were picked comes here).
 *
 * Staff in View as can open every practice screen to coach a contractor, but
 * nothing they do there counts: steps count only when the contractor does
 * them. Staff mark a contractor Qualified on the contractor's admin page.
 */

export type OnboardingResult = { ok: true; message?: string; next?: string; qualified?: boolean } | { ok: false; error: string }

export type QuizResult =
  | { ok: true; passed: true; message: string; next: string; qualified: boolean }
  | { ok: true; passed: false; wrong: { index: number; explain: string }[] }
  | { ok: false; error: string }

const VIEW_AS =
  'You’re viewing as this contractor, so this practice step wasn’t saved: steps only count when they do them. To mark them Qualified, use Qualified on their admin page.'
const NOT_ON = 'Getting started isn’t switched on yet. Try again later, or ask Crazy Seal in Support.'

type Begun = { ok: true; viewer: ContractorViewer; record: OnboardingRecord; content: OnboardingContent; hasVideo: boolean } | { ok: false; error: string }

/** Who may do this step now: the role, not View as, 065 applied, and every step before it done. */
async function begin(step: OnboardingStep): Promise<Begun> {
  const g = await portalAction(STEP_INFO[step].needs)
  if (!g.ok) return g
  if (g.viewer.viewAs) return { ok: false, error: VIEW_AS }
  const [record, content] = await Promise.all([readOnboarding(g.viewer.contractor.id), readOnboardingContent()])
  if (!record.available) return { ok: false, error: NOT_ON }
  const hasVideo = Boolean(content.video)
  const done = stepsDone(record)
  if (!stepOpen(step, done, hasVideo)) {
    const next = nextStep(done, hasVideo)
    return { ok: false, error: next ? `Take the steps in order. First: ${STEP_INFO[next].title.toLowerCase()}.` : 'Take the steps in order.' }
  }
  return { ok: true, viewer: g.viewer, record, content, hasVideo }
}

function revalidate() {
  revalidatePath('/portal', 'layout')
}

/**
 * Records the step for the company. A step is recorded once (the first time
 * counts), except the practice kit, which keeps the latest kit. Then, if
 * every step is done, the company becomes Qualified.
 */
async function finish(b: Extract<Begun, { ok: true }>, step: OnboardingStep, data: Record<string, unknown>, opts: { replace?: boolean } = {}): Promise<{ ok: true; qualified: boolean } | { ok: false; error: string }> {
  const { viewer } = b
  const first = !b.record.steps[step]
  const db = createAdminClient()
  const { error } = await db.from('contractor_onboarding_steps').upsert(
    {
      contractor_id: viewer.contractor.id,
      step,
      completed_at: new Date().toISOString(),
      completed_by: viewer.hasAccount ? viewer.proUserId : null,
      completed_by_name: viewer.name.slice(0, 120),
      data,
    },
    { onConflict: 'contractor_id,step', ignoreDuplicates: !opts.replace },
  )
  if (error) {
    console.error('[onboarding] step', step, error.message)
    return { ok: false, error: 'That didn’t save. Try again.' }
  }
  if (first) {
    await logActivity(viewer, { entity: 'onboarding', entityId: step, action: 'update', summary: `${viewer.name} finished the getting-started step “${STEP_INFO[step].short}”` })
  }
  const qualified = await qualifyIfDone(viewer, b.hasVideo)
  revalidate()
  return { ok: true, qualified }
}

/** Makes the company Qualified when every step is done and it isn't yet. True when this call did it. */
async function qualifyIfDone(viewer: ContractorViewer, hasVideo: boolean): Promise<boolean> {
  const now = await readOnboarding(viewer.contractor.id)
  if (now.qualifiedAt || !allStepsDone(stepsDone(now), hasVideo)) return false
  const db = createAdminClient()
  const at = new Date().toISOString()
  const { error: rowError } = await db.from('contractor_onboarding').upsert({ contractor_id: viewer.contractor.id }, { onConflict: 'contractor_id', ignoreDuplicates: true })
  if (rowError) {
    console.error('[onboarding] qualify row', rowError.message)
    return false
  }
  // Only while not Qualified yet, so two last steps finishing at once qualify it once.
  const { data, error } = await db
    .from('contractor_onboarding')
    .update({ qualified_at: at, qualified_by: QUALIFIED_BY_ONBOARDING, note: null, updated_at: at, updated_by: viewer.name.slice(0, 120) })
    .eq('contractor_id', viewer.contractor.id)
    .is('qualified_at', null)
    .select('contractor_id')
  if (error) {
    console.error('[onboarding] qualify', error.message)
    return false
  }
  if (!data?.length) return false
  await logActivity(viewer, { entity: 'onboarding', entityId: 'qualified', action: 'update', summary: `${viewer.name} finished getting started: ${viewer.contractorName} is a Qualified Crazy Seal contractor` })
  return true
}

const done = (r: { ok: true; qualified: boolean }, message: string, next: string): OnboardingResult => ({
  ok: true,
  qualified: r.qualified,
  message: r.qualified ? 'You’re Qualified!' : message,
  next: r.qualified ? GET_STARTED : next,
})

/** The steps that are done by tapping a button: the video, the marketing and the customer page. */
export async function confirmOnboardingStep(step: unknown): Promise<OnboardingResult> {
  if (step !== 'video' && step !== 'marketing' && step !== 'page') return { ok: false, error: 'That step isn’t done this way.' }
  const b = await begin(step)
  if (!b.ok) return b
  if (step === 'video' && !b.hasVideo) return { ok: false, error: 'The welcome video isn’t ready yet, so there’s nothing to watch. Carry on with the next step.' }
  const r = await finish(b, step, {})
  if (!r.ok) return r
  return done(r, 'Done', GET_STARTED)
}

/** The engine's price for the practice kit: the contractor's own price, through the onboarding gate, as a real quote is priced. */
async function practicePrice(viewer: ContractorViewer, inputs: ReturnType<typeof parseRoofInputs>, shipTo: ShipTo | null) {
  if ('error' in inputs) throw new Error(inputs.error)
  const c = viewer.contractor
  const [ctx, orderCount, qualified] = await Promise.all([loadPricing(), contractorOrderCount(c).catch(() => null), contractorQualified(c.id)])
  const own = gateDiscounts({ contractorTierId: c.pricing_tier_id, orderCount }, { gated: ctx.settings.qualified_discounts, qualified, jobLevels: ctx.settings.job_discounts, tiers: ctx.tiers, offerPct: ctx.settings.offer_discount_pct })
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
 * Saves the practice kit: the quote builder's answers, priced by the engine.
 * Nothing goes into Quotes, nothing is emailed, nothing goes to Shopify.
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
  // A practice order placed before stays the order of this kit.
  if (b.record.steps.order) {
    const order: PracticeOrder = { number: PRACTICE_ORDER_NUMBER, total: kit.total, summary: kit.summary }
    const { error } = await createAdminClient().from('contractor_onboarding_steps').update({ data: order }).eq('contractor_id', b.viewer.contractor.id).eq('step', 'order')
    if (error) console.error('[onboarding] practice order total', error.message)
  }
  return done(saved, 'Practice kit saved', `${GET_STARTED}order/`)
}

/** Places the practice order for the practice kit. Pretend: nothing is charged, shipped or sent to Shopify. */
export async function placePracticeOrder(): Promise<OnboardingResult> {
  const b = await begin('order')
  if (!b.ok) return b
  const kit = readPracticeKit(b.record.steps.quote?.data)
  if (!kit) return { ok: false, error: 'Build your practice kit first.' }
  const order: PracticeOrder = { number: PRACTICE_ORDER_NUMBER, total: kit.total, summary: kit.summary }
  const r = await finish(b, 'order', order as unknown as Record<string, unknown>)
  if (!r.ok) return r
  return done(r, 'Practice order placed', `${GET_STARTED}order/`)
}

/**
 * The practice warranty: the real form's required answers, checked as the
 * real route checks them, for the practice order. The photos never leave the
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
  const before = Number(input?.before_photos)
  const after = Number(input?.after_photos)
  const rating = Number(input?.rating)
  if (!name || !email) return { ok: false, error: 'Add the owner’s name and a valid email.' }
  if (!orderNumber) return { ok: false, error: 'Pick the order this job’s Crazy Seal came from.' }
  if (orderNumber !== order.number) return { ok: false, error: `Pick your practice order, ${order.number}.` }
  if (!(before >= 1) || !(after >= 1)) return { ok: false, error: 'Add at least one before photo and one after photo.' }
  if (!(Number.isInteger(rating) && rating >= 1 && rating <= 5)) return { ok: false, error: 'Rate this Crazy Seal job.' }
  if (input?.warranty_consent !== true) return { ok: false, error: 'Tick the warranty agreement.' }
  const warranty: PracticeWarranty = {
    orderNumber,
    projectType: text(input?.project_type, 40) || null,
    before: Math.min(50, Math.floor(before)),
    after: Math.min(50, Math.floor(after)),
    rating,
  }
  const r = await finish(b, 'warranty', warranty as unknown as Record<string, unknown>)
  if (!r.ok) return r
  return done(r, 'Practice warranty registered', `${GET_STARTED}quiz/`)
}

/** Checks the quiz on the server (the browser never gets the answers). Every answer right finishes the step. */
export async function submitOnboardingQuiz(answers: unknown): Promise<QuizResult> {
  const b = await begin('quiz')
  if (!b.ok) return b
  const quiz = await onboardingQuiz(b.content)
  const check = checkQuiz(quiz, answers)
  if (!check.passed) return { ok: true, passed: false, wrong: check.wrong }
  const r = await finish(b, 'quiz', { questions: quiz.length })
  if (!r.ok) return r
  return { ok: true, passed: true, qualified: r.qualified, message: r.qualified ? 'You’re Qualified!' : 'Every answer right', next: GET_STARTED }
}

/**
 * Every step is done but Qualified didn't save (a write that failed after the
 * last step): tries again. Not in View as.
 */
export async function finishOnboarding(): Promise<OnboardingResult> {
  const g = await portalAction('dashboard.view')
  if (!g.ok) return g
  if (g.viewer.viewAs) return { ok: false, error: VIEW_AS }
  const [record, content] = await Promise.all([readOnboarding(g.viewer.contractor.id), readOnboardingContent()])
  if (!record.available) return { ok: false, error: NOT_ON }
  if (record.qualifiedAt) return { ok: true, qualified: false, message: 'Already Qualified', next: GET_STARTED }
  const hasVideo = Boolean(content.video)
  if (!allStepsDone(stepsDone(record), hasVideo)) return { ok: false, error: 'Some steps aren’t done yet. Open Get started to see which.' }
  const qualified = await qualifyIfDone(g.viewer, hasVideo)
  revalidate()
  return qualified ? { ok: true, qualified: true, message: 'You’re Qualified!', next: GET_STARTED } : { ok: false, error: 'That didn’t save. Try again in a minute, or ask Crazy Seal in Support.' }
}
