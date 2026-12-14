'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { logActivity } from '@/lib/contractor/activity'
import { portalAction } from '@/lib/contractor/guard'
import { can, seesRecord } from '@/lib/contractor/roles'
import type { ContractorViewer } from '@/lib/contractor/viewer'
import { parseRoofInputs, roofSummary, round2 } from '@/lib/pricing/engine'
import { stripCosts, usd, type Handoff, type RoofInputs, type ShipTo } from '@/lib/pricing/types'
import { CLAIM_MS, closeCheckoutFirst, createCheckout } from './checkout'
import { CheckoutNotClosed, createQuote, priceQuoteAsNow, QuoteError, repriceQuote, sameShipTo, updateBuyerInfo } from './create'
import { getQuote } from './data'
import { getPortalQuote } from './portal'
import { lockedSincePriced } from '@/lib/onboarding/requote'
import { emailStaff } from './emails'
import { requestHandoff } from './handoff'
import { deleteLock, editLock, termsOrderRequested } from './locks'
import { cleanShipTo } from './public'
import { itemId, PROPOSAL_COMPONENTS, PROPOSAL_UNITS, proposalBreakdown, type Proposal, type ProposalComponent, type ProposalItem, type ProposalUnit } from './proposal'
import { isActive, isExpired, type QuoteRow } from './types'
import { demoRefusal } from '@/lib/contractor/demo'

/**
 * The contractor portal's quote writes (/portal/quotes). Creating, changing
 * and deleting a quote take quotes.create; ordering takes orders.create. A
 * quote belongs to the viewer's contractor, and a role without
 * sales.view_all only reaches the quotes they made. Staff in View as can do
 * all of it, as the account they're viewing.
 */

/** What the builder needs about a quote it just saved. */
export interface SavedQuote {
  id: string
  number: string
  revision: number
  total: number
  expiresAt: string
}

export type QuoteActionResult = { ok: true; message?: string; id?: string; url?: string; quote?: SavedQuote } | { ok: false; error: string }

const actorOf = (v: ContractorViewer) => `${v.name} (${v.contractorName})`

const savedQuote = (q: QuoteRow): SavedQuote => ({ id: q.id, number: q.number, revision: q.revision, total: q.total, expiresAt: q.expires_at })

/** The quote, if it's this contractor's and the viewer may see it. */
async function ownQuote(viewer: ContractorViewer, id: string): Promise<QuoteRow | null> {
  const quote = await getQuote(id)
  if (!quote || quote.contractor_id !== viewer.contractor.id) return null
  return seesRecord(viewer, [quote.created_by_pro_user]) ? quote : null
}

/** Whether a contractor on terms already asked Crazy Seal to invoice the quote. */
async function termsOrdered(quoteId: string): Promise<boolean> {
  const { data } = await createAdminClient().from('quote_events').select('kind, data').eq('quote_id', quoteId).eq('kind', 'handoff')
  return termsOrderRequested((data ?? []) as { kind: string; data: Record<string, unknown> | null }[])
}

export interface PortalQuoteInput {
  inputs: unknown
  projectId?: string | null
  shipTo?: unknown
  notes?: string | null
}

type Answers = { inputs: RoofInputs; shipTo: ShipTo | null; notes: string | null }

/** The builder's answers, checked. */
function readAnswers(input: PortalQuoteInput | null | undefined): { ok: true; answers: Answers } | { ok: false; error: string } {
  const inputs = parseRoofInputs(input?.inputs)
  if ('error' in inputs) return { ok: false, error: inputs.error }
  const shipTo: ShipTo | null = cleanShipTo(input?.shipTo)
  if (shipTo?.zip && !/^\d{5}(-\d{4})?$/.test(shipTo.zip)) return { ok: false, error: 'The ship-to ZIP needs 5 digits.' }
  const notes = typeof input?.notes === 'string' ? input.notes.trim().slice(0, 3000) || null : null
  return { ok: true, answers: { inputs, shipTo, notes } }
}

interface QuoteProject {
  id: string
  name: string
  stage: string
  assigned_to: string | null
  created_by: string | null
  ops_lead_id: string | null
}

/**
 * The project a quote goes on: one of the contractor's that the viewer sees,
 * and not complete or lost (as the builder's list). The project the quote is
 * already on is kept as it is.
 */
async function projectForQuote(viewer: ContractorViewer, projectId: unknown, current: string | null = null): Promise<{ ok: true; project: QuoteProject | null } | { ok: false; error: string }> {
  const id = typeof projectId === 'string' && projectId ? projectId : null
  if (!id) return { ok: true, project: null }
  const { data } = await createAdminClient()
    .from('contractor_projects')
    .select('id, name, stage, assigned_to, created_by, ops_lead_id')
    .eq('id', id)
    .eq('contractor_id', viewer.contractor.id)
    .maybeSingle<QuoteProject>()
  if (id === current) return { ok: true, project: data ?? null }
  // Putting a quote on a job is work on the job: a Team member without Jobs saves quotes on their own.
  if (!can(viewer, 'projects.view')) return { ok: false, error: 'You don’t have access to jobs, so this quote can’t go on one. Save it on its own.' }
  if (!data || !seesRecord(viewer, [data.assigned_to, data.created_by, data.ops_lead_id])) return { ok: false, error: 'That project isn’t one of yours.' }
  if (data.stage === 'complete' || data.stage === 'lost') return { ok: false, error: `That project is ${data.stage === 'complete' ? 'complete' : 'marked lost'}. Reopen it to quote it again.` }
  return { ok: true, project: data }
}

/** Quoting a project in Lead moves it to Quoted. */
async function markQuoted(viewer: ContractorViewer, project: QuoteProject): Promise<void> {
  if (project.stage !== 'lead') return
  const { data: moved } = await createAdminClient()
    .from('contractor_projects')
    .update({ stage: 'quoted', updated_at: new Date().toISOString() })
    .eq('id', project.id)
    .eq('contractor_id', viewer.contractor.id)
    .eq('stage', 'lead')
    .select('id')
  if (moved?.length) {
    await logActivity(viewer, { entity: 'projects', entityId: project.id, action: 'update', summary: `${viewer.name} moved ${project.name} to Quoted`, changes: { stage: ['lead', 'quoted'] } })
  }
}

/** Freight and anything the store couldn't price need staff now; terms wait until they order. */
const NEEDS_STAFF_NOW = (h: Handoff | null) => h === 'freight' || h === 'no_access'

async function tellStaffIfNeeded(quote: QuoteRow, before: Handoff | null = null): Promise<void> {
  if (NEEDS_STAFF_NOW(quote.handoff) && quote.handoff !== before) {
    await emailStaff(quote, `Contractor quote needs staff: ${quote.handoff === 'freight' ? 'freight to quote' : 'materials to price'}`)
  }
}

function revalidateQuote(id: string, projectIds: (string | null | undefined)[] = []) {
  revalidatePath('/portal/quotes')
  revalidatePath(`/portal/quotes/${id}`)
  for (const p of new Set(projectIds.filter(Boolean))) revalidatePath(`/portal/projects/${p}`)
}

export async function createPortalQuote(input: PortalQuoteInput): Promise<QuoteActionResult> {
  const g = await portalAction('quotes.create')
  if (!g.ok) return g
  const viewer = g.viewer
  const read = readAnswers(input)
  if (!read.ok) return read
  const { inputs, shipTo, notes } = read.answers
  const picked = await projectForQuote(viewer, input?.projectId)
  if (!picked.ok) return picked
  const project = picked.project

  let quote: QuoteRow
  try {
    quote = await createQuote(
      {
        audience: 'contractor',
        source: 'portal',
        inputs,
        buyer: {
          name: viewer.name,
          email: viewer.email || viewer.contractor.email || '',
          phone: viewer.contractor.phone,
          company: viewer.contractorName,
          buyerRole: 'contractor',
          zip: shipTo?.zip ?? viewer.contractor.zip,
          shipTo,
        },
        contractor: viewer.contractor,
        projectId: project?.id ?? null,
        repId: viewer.contractor.rep_id,
        createdByProUser: viewer.hasAccount ? viewer.proUserId : null,
        notes,
      },
      actorOf(viewer),
    )
  } catch (err) {
    if (err instanceof QuoteError) return { ok: false, error: err.message }
    console.error('[portal quotes] create failed', err)
    return { ok: false, error: 'The quote couldn’t be saved. Try again.' }
  }

  await logActivity(viewer, {
    entity: 'quotes',
    entityId: quote.id,
    action: 'create',
    summary: `${viewer.name} priced materials ${project ? `for ${project.name}` : `for ${roofSummary(inputs)}`}: ${quote.number}, ${usd(quote.total)}`,
  })
  if (project) await markQuoted(viewer, project)
  await tellStaffIfNeeded(quote)

  revalidateQuote(quote.id, [project?.id])
  return { ok: true, id: quote.id, message: `${quote.number} saved`, quote: savedQuote(quote) }
}

/** The saved answers are the same as these (jsonb keeps no key order, so field by field). */
function sameAnswers(q: QuoteRow, a: Answers, projectId: string | null): boolean {
  const keys = ['application', 'installMethod', 'sqft', 'rvLengthFt', 'deckLengthFt', 'deckSqft', 'seamsFt', 'color'] as const
  return (
    keys.every((k) => (q.inputs[k] ?? null) === (a.inputs[k] ?? null)) &&
    (q.inputs.roofType ?? null) === (a.inputs.roofType ?? null) &&
    sameShipTo(q.ship_to, a.shipTo) &&
    (q.notes ?? null) === a.notes &&
    (q.project_id ?? null) === projectId
  )
}

/**
 * "Save changes" in the builder for a saved quote (/portal/quotes/<id>/edit):
 * new answers, priced again at today's prices as the next revision, with a
 * new live offer (repriceQuote with `changes`; an open checkout is closed
 * first). `revision` is the one the builder opened. Not for an ordered or
 * closed quote, or one a contractor on terms already asked Crazy Seal to
 * invoice (editLock).
 */
export async function updatePortalQuote(id: string, input: PortalQuoteInput & { revision?: number }): Promise<QuoteActionResult> {
  const g = await portalAction('quotes.create')
  if (!g.ok) return g
  const viewer = g.viewer
  const quote = await ownQuote(viewer, id)
  if (!quote) return { ok: false, error: 'Quote not found. It may have been deleted.' }
  const locked = editLock(quote, await termsOrdered(id))
  if (locked) return { ok: false, error: locked }
  const read = readAnswers(input)
  if (!read.ok) return read
  const picked = await projectForQuote(viewer, input?.projectId, quote.project_id)
  if (!picked.ok) return picked
  const project = picked.project
  const projectId = project?.id ?? null
  const fromRevision = Number(input?.revision)
  if (!Number.isInteger(fromRevision)) return { ok: false, error: 'Reload the page and try again.' }
  if (fromRevision !== quote.revision) return { ok: false, error: 'This quote changed since you opened it (someone repriced or changed it). Reload to see it, then make your changes again.' }
  // The same answers make no new revision (and no new live offer).
  if (sameAnswers(quote, read.answers, projectId)) return { ok: true, id, message: 'Nothing changed since it was saved.', quote: savedQuote(quote) }

  let next: QuoteRow
  try {
    next = await repriceQuote(quote, { actor: actorOf(viewer), reason: 'Changed in the portal’s quote builder.', changes: { ...read.answers, projectId, fromRevision } })
  } catch (err) {
    if (!(err instanceof QuoteError)) console.error('[portal quotes] update failed', err)
    revalidateQuote(id)
    return { ok: false, error: err instanceof QuoteError || err instanceof CheckoutNotClosed ? err.message : 'The changes couldn’t be saved. Try again.' }
  }
  const total = next.total === quote.total ? usd(next.total) : `${usd(quote.total)} → ${usd(next.total)}`
  await logActivity(viewer, { entity: 'quotes', entityId: id, action: 'update', summary: `${viewer.name} changed ${quote.number} to ${roofSummary(next.inputs)}: ${total}` })
  if (project && projectId !== quote.project_id) await markQuoted(viewer, project)
  await tellStaffIfNeeded(next, quote.handoff)

  revalidateQuote(id, [quote.project_id, projectId])
  return { ok: true, id, message: `Saved as revision ${next.revision}`, quote: savedQuote(next) }
}

/**
 * "Delete quote": gone from the portal and the admin, with its history and
 * customer proposal (the team's activity feed keeps a line). Its checkout is
 * closed in Shopify first, so no invoice for it can be paid once it's gone;
 * if that draft was just paid the quote is ordered now and stays, and if
 * Shopify can't close it nothing is deleted. Not for an ordered quote, or
 * one a contractor on terms asked Crazy Seal to invoice (deleteLock). Staff
 * are told when the quote was with them.
 */
export async function deletePortalQuote(id: string): Promise<QuoteActionResult> {
  const g = await portalAction('quotes.create')
  if (!g.ok) return g
  const viewer = g.viewer
  const quote = await ownQuote(viewer, id)
  if (!quote) return { ok: false, error: 'Quote not found. It may have been deleted already.' }
  const locked = deleteLock(quote, await termsOrdered(id))
  if (locked) return { ok: false, error: locked }

  const ready = await closeCheckoutFirst(quote, { actor: actorOf(viewer), reason: 'deleting it' })
  if (!ready.ok) {
    revalidateQuote(id)
    return { ok: false, error: ready.paid ? `${ready.error} It stays on record with its order.` : ready.error }
  }
  const stale = new Date(Date.now() - CLAIM_MS).toISOString()
  const { data, error } = await createAdminClient()
    .from('quotes')
    .delete()
    .eq('id', id)
    .eq('contractor_id', viewer.contractor.id)
    .in('status', ['open', 'checkout', 'lost', 'cancelled'])
    .is('shopify_draft_order_id', null)
    .is('shopify_order_id', null)
    // Not while another request is opening its checkout (a fresh claim, with no draft yet).
    .or(`status.neq.checkout,checkout_at.is.null,checkout_at.lt."${stale}"`)
    .select('id')
  if (error) {
    console.error('[portal quotes] delete failed', error.message)
    return { ok: false, error: 'The quote couldn’t be deleted. Try again.' }
  }
  if (!data?.length) {
    revalidateQuote(id)
    return { ok: false, error: 'This quote changed, or its checkout is opening right now. Reload and try again.' }
  }

  await logActivity(viewer, { entity: 'quotes', entityId: id, action: 'delete', summary: `${viewer.name} deleted quote ${quote.number} (${roofSummary(quote.inputs)}, ${usd(quote.total)})` })
  const current = ready.quote
  if (isActive(current) && (current.handoff === 'freight' || current.handoff === 'no_access' || current.handoff === 'specialist')) {
    await emailStaff(current, 'A contractor deleted a quote that was with staff', `${viewer.name} at ${viewer.contractorName} deleted ${current.number} in the portal, so there’s nothing left to do on it.`, { link: false })
  }
  revalidateQuote(id, [quote.project_id])
  return { ok: true, message: `${quote.number} deleted` }
}

export async function savePortalQuoteInfo(id: string, input: { phone?: string; shipTo?: unknown }): Promise<QuoteActionResult> {
  const g = await portalAction('quotes.create')
  if (!g.ok) return g
  const quote = await ownQuote(g.viewer, id)
  if (!quote) return { ok: false, error: 'Quote not found.' }
  const phone = typeof input?.phone === 'string' ? input.phone.trim().slice(0, 40) : undefined
  if (phone && phone.replace(/\D/g, '').length < 10) return { ok: false, error: 'Check the phone number.' }
  const shipTo = input && 'shipTo' in input ? cleanShipTo(input.shipTo) : undefined
  if (shipTo?.zip && !/^\d{5}(-\d{4})?$/.test(shipTo.zip)) return { ok: false, error: 'The ZIP needs 5 digits.' }
  try {
    await updateBuyerInfo(quote, { phone, shipTo }, actorOf(g.viewer))
  } catch (err) {
    return { ok: false, error: err instanceof QuoteError || err instanceof CheckoutNotClosed ? err.message : 'Couldn’t save that. Try again.' }
  }
  await logActivity(g.viewer, { entity: 'quotes', entityId: id, action: 'update', summary: `${g.viewer.name} added shipping details to ${quote.number}` })
  revalidatePath(`/portal/quotes/${id}`)
  return { ok: true, message: 'Saved' }
}

export async function refreshPortalQuote(id: string): Promise<QuoteActionResult> {
  const g = await portalAction('quotes.create')
  if (!g.ok) return g
  const quote = await ownQuote(g.viewer, id)
  if (!quote) return { ok: false, error: 'Quote not found.' }
  // The price is a live offer: it can be refreshed once it has ended, or sooner when it was priced
  // without a discount that needed Qualified and the contractor is Qualified now.
  const expired = isExpired(quote)
  const unlocked = !expired && (await lockedSincePriced(quote))
  if (!expired && !unlocked) return { ok: false, error: 'This price is still held. You can refresh it once the hold ends.' }
  // The early refresh changes a held price, so it follows Save changes' rule (not once Crazy Seal was asked to invoice it).
  if (unlocked) {
    const locked = editLock(quote, await termsOrdered(quote.id))
    if (locked) return { ok: false, error: locked }
    // Only when it really lowers the price: never trade a held price for a higher one.
    try {
      const preview = await priceQuoteAsNow(quote)
      if (!(preview.total < quote.total)) return { ok: false, error: 'Refreshing wouldn’t lower this price today, so it keeps the price it’s held at.' }
    } catch (err) {
      return { ok: false, error: err instanceof QuoteError ? err.message : 'Couldn’t check the price. Try again.' }
    }
  }
  let next: QuoteRow
  try {
    next = await repriceQuote(quote, {
      actor: actorOf(g.viewer),
      reason: unlocked ? 'Refreshed from the contractor portal to add the contractor discount Qualified unlocked.' : 'Refreshed from the contractor portal after the offer ended.',
    })
    await logActivity(g.viewer, { entity: 'quotes', entityId: id, action: 'update', summary: `${g.viewer.name} refreshed prices on ${quote.number}: ${usd(next.total)}` })
  } catch (err) {
    return { ok: false, error: err instanceof QuoteError || err instanceof CheckoutNotClosed ? err.message : 'Couldn’t refresh prices. Try again.' }
  }
  revalidatePath(`/portal/quotes/${id}`)
  if (unlocked && next.total < quote.total) return { ok: true, message: `Price refreshed with your contractor discount: ${usd(next.total)}, down from ${usd(quote.total)}. Held again.` }
  return { ok: true, message: `Price refreshed at today’s prices: ${usd(next.total)}. Held again.` }
}

/**
 * "Place order": a contractor on payment terms has Crazy Seal invoice them
 * (staff are told); everyone else gets the Shopify checkout for the quote and
 * is sent to its invoice link. Terms are read now, not when the quote was
 * made: a contractor moved to card has the quote priced again first (and
 * checks it); one moved to terms has any open checkout closed first.
 */
export async function placePortalOrder(id: string): Promise<QuoteActionResult> {
  const g = await portalAction('orders.create')
  if (!g.ok) return g
  const viewer = g.viewer
  // A View as demo (src/lib/contractor/demo.ts) orders nothing: no Shopify checkout, no order on terms.
  const demo = demoRefusal(viewer)
  if (demo) return { ok: false, error: demo }
  // The quote's own page's rule: this contractor's, and the viewer's own unless they see everyone's work.
  const quote = await getPortalQuote(viewer, id)
  if (!quote) return { ok: false, error: 'Quote not found.' }

  if (viewer.contractor.payment_terms === 'terms') {
    // An order on terms skips Shopify's checkout, so it gets the checks that checkout makes:
    // the quote is still open, its offer hasn't ended, and nothing it needs is missing.
    if (!isActive(quote)) return { ok: false, error: `This quote is ${quote.status}.` }
    if (!quote.lines.length) return { ok: false, error: 'This quote has no materials.' }
    if (isExpired(quote)) return { ok: false, error: 'These prices have expired. Refresh them first.' }
    if (quote.missing.length) return { ok: false, error: 'Add the shipping details this order needs first.' }
    // An invoice from when they paid by card closes first, so they can't pay it as well.
    const ready = await closeCheckoutFirst(quote, { actor: actorOf(viewer), reason: 'ordering on terms' })
    if (!ready.ok) {
      revalidatePath(`/portal/quotes/${id}`)
      return { ok: false, error: ready.error }
    }
    const asked = await requestHandoff(ready.quote, 'terms_order', { actor: actorOf(viewer) })
    if (!asked.queued) return { ok: false, error: 'This quote changed while you were working. Reload and try again.' }
    await logActivity(viewer, { entity: 'quotes', entityId: id, action: 'update', summary: `${viewer.name} ordered ${quote.number} on terms (${usd(quote.total)})` })
    revalidatePath(`/portal/quotes/${id}`)
    return { ok: true, message: 'Sent to Crazy Seal. They’ll confirm the order and invoice you.' }
  }

  // Paying by card now: a quote made while they were on terms still says Crazy Seal invoices them,
  // which nobody would act on, and the terms handoff may hide another (materials the store couldn't
  // price). It is priced again at today's prices, which works every handoff out afresh, and the
  // contractor checks the new price before ordering.
  if (quote.handoff === 'terms') {
    try {
      const next = await repriceQuote(quote, { actor: actorOf(viewer), reason: 'The contractor now pays by card.' })
      await logActivity(viewer, { entity: 'quotes', entityId: id, action: 'update', summary: `${viewer.name} refreshed ${quote.number} for card payment: ${usd(next.total)}` })
    } catch (err) {
      return { ok: false, error: err instanceof QuoteError || err instanceof CheckoutNotClosed ? err.message : 'Couldn’t place the order. Try again.' }
    }
    revalidatePath(`/portal/quotes/${id}`)
    return { ok: true, message: 'Your account now pays by card, so this quote was refreshed at today’s prices. Check it, then press Place order.' }
  }

  const result = await createCheckout(quote, { actor: actorOf(viewer) })
  if (!result.ok) {
    revalidatePath(`/portal/quotes/${id}`)
    return { ok: false, error: result.error }
  }
  await logActivity(viewer, { entity: 'quotes', entityId: id, action: 'update', summary: `${viewer.name} opened checkout for ${quote.number} (${usd(quote.total)})` })
  revalidatePath(`/portal/quotes/${id}`)
  return { ok: true, url: result.url }
}

/** Text from the builder, trimmed and capped; empty is null. */
function text(v: unknown, max: number): string | null {
  const t = typeof v === 'string' ? v.trim().slice(0, max) : ''
  return t || null
}

/** A number in [min, max], or null when it isn't one. */
function num(v: unknown, min: number, max: number): number | null {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/[$,%\s]/g, ''))
  return Number.isFinite(n) && n >= min && n <= max ? n : null
}

/**
 * The contractor's proposal to their own customer (lib/quotes/proposal.ts):
 * the Crazy Seal materials from this quote at their markup, the labor and
 * other lines they add to each component, and the discount, tax, deposit and
 * terms. Prices it again here from the quote's own lines, so the saved total
 * is the one the printable proposal shows.
 */
export async function savePortalProposal(id: string, input: Partial<Proposal>): Promise<QuoteActionResult> {
  const g = await portalAction('quotes.create')
  if (!g.ok) return g
  const quote = await ownQuote(g.viewer, id)
  if (!quote) return { ok: false, error: 'Quote not found.' }

  const markup = num(input?.materialMarkupPct, 0, 1000)
  if (markup == null) return { ok: false, error: 'Markup on materials is a percent from 0 to 1,000.' }
  const rawItems = Array.isArray(input?.items) ? input.items : []
  if (rawItems.length > 80) return { ok: false, error: 'A proposal holds up to 80 lines.' }
  const items: ProposalItem[] = []
  for (const raw of rawItems) {
    const description = text(raw?.description, 200)
    const quantity = num(raw?.quantity, 0, 10_000_000)
    const rate = num(raw?.rate, 0, 10_000_000)
    if (!description && !rate) continue // an empty line
    if (!description) return { ok: false, error: 'Every line needs a description.' }
    if (quantity == null) return { ok: false, error: `“${description}”: the quantity is a number.` }
    if (rate == null) return { ok: false, error: `“${description}”: the price is a dollar amount.` }
    items.push({
      id: text(raw?.id, 40) ?? itemId(),
      component: (PROPOSAL_COMPONENTS as readonly string[]).includes(raw?.component as string) ? (raw.component as ProposalComponent) : 'additional',
      description,
      quantity: round2(quantity),
      unit: (PROPOSAL_UNITS as readonly string[]).includes(raw?.unit as string) ? (raw.unit as ProposalUnit) : 'ea',
      rate: round2(rate),
    })
  }
  const discount = num(input?.discount ?? 0, 0, 10_000_000)
  const taxPct = num(input?.taxPct ?? 0, 0, 25)
  const depositPct = num(input?.depositPct ?? 0, 0, 100)
  const validDays = num(input?.validDays ?? 30, 1, 365)
  const warranty = input?.workmanshipYears == null || String(input.workmanshipYears).trim() === '' ? null : num(input.workmanshipYears, 0, 50)
  if (discount == null) return { ok: false, error: 'The discount is a dollar amount.' }
  if (taxPct == null) return { ok: false, error: 'Sales tax is a percent from 0 to 25.' }
  if (depositPct == null) return { ok: false, error: 'The deposit is a percent from 0 to 100.' }
  if (validDays == null) return { ok: false, error: 'The price holds for 1 to 365 days.' }
  if (input?.workmanshipYears != null && String(input.workmanshipYears).trim() !== '' && warranty == null) return { ok: false, error: 'The workmanship warranty is 0 to 50 years.' }

  const priced = {
    materialMarkupPct: round2(markup),
    items,
    discount: round2(discount),
    taxPct: round2(taxPct),
    taxMaterialsOnly: input?.taxMaterialsOnly !== false,
    depositPct: round2(depositPct),
  }
  // Saved with the proposal, so the printable one keeps these prices if the quote is repriced later.
  const materials = stripCosts(quote.lines)
  const freight = quote.shipping_total ?? 0
  const breakdown = proposalBreakdown(materials, freight, priced)
  const proposal: Proposal = {
    version: 2,
    customerName: text(input?.customerName, 160),
    customerEmail: text(input?.customerEmail, 254),
    customerPhone: text(input?.customerPhone, 40),
    siteAddress: text(input?.siteAddress, 240),
    title: text(input?.title, 160) ?? 'Roof restoration',
    scope: text(input?.scope, 4000),
    ...priced,
    discount: breakdown.discount,
    validDays: Math.round(validDays),
    workmanshipYears: warranty == null ? null : Math.round(warranty),
    terms: text(input?.terms, 6000),
    showLinePrices: input?.showLinePrices !== false,
    materials,
    freight,
    total: breakdown.total,
    updatedAt: new Date().toISOString(),
  }
  const { error } = await createAdminClient().from('quotes').update({ proposal, updated_at: proposal.updatedAt }).eq('id', id).eq('contractor_id', g.viewer.contractor.id)
  if (error) return { ok: false, error: 'Couldn’t save the proposal.' }
  await logActivity(g.viewer, { entity: 'quotes', entityId: id, action: 'update', summary: `${g.viewer.name} updated the customer proposal on ${quote.number}: ${usd(proposal.total)}` })
  revalidatePath(`/portal/quotes/${id}`)
  return { ok: true, message: 'Proposal saved' }
}
