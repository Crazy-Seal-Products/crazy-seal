'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import type { ActionResult } from '@/components/portal/admin/controls'
import { logContractorActivity } from '@/lib/contractor/activity'
import { requirePortalAdmin, type PortalAdmin } from '@/lib/portal/admin/auth'
import { getRepRoster, repForAdmin } from '@/lib/portal/admin/reps'
import { canDeleteQuotes } from '@/lib/portal/admin/sections'
import { roofSummary } from '@/lib/pricing/engine'
import { getPricingSettings } from '@/lib/pricing/settings'
import { usd } from '@/lib/pricing/types'
import { CLAIM_MS, closeCheckoutFirst, createCheckout, linkOrderToProject, NO_DRAFT, retireDraft } from './checkout'
import { CheckoutNotClosed, QuoteError, repriceQuote } from './create'
import { getQuote } from './data'
import { emailQuoteToBuyer } from './emails'
import { addQuoteEvent } from './events'
import { sendQuoteToBuyer, tagReusedDraft, takeForRep } from './send'
import { isActive, repSeesQuote, type PriceOverride, type QuoteRow } from './types'

/**
 * Staff writes to a quote (Admin > Quotes > a quote). Every one takes the
 * Quotes section; a Sales rep only reaches quotes whose rep is them
 * (sales_reps.staff_email = their login) and the website's quotes no rep has
 * yet (repSeesQuote). Each leaves a quote_events line.
 */

type Found = { ok: true; admin: PortalAdmin; quote: QuoteRow } | { ok: false; error: string }

async function staffQuote(id: string): Promise<Found> {
  const admin = await requirePortalAdmin('quotes')
  const quote = await getQuote(id)
  if (!quote) return { ok: false, error: 'Quote not found' }
  if (admin.role === 'sales_rep' && !repSeesQuote(quote, repForAdmin(admin, await getRepRoster())?.id ?? null)) {
    return { ok: false, error: 'This quote belongs to another rep.' }
  }
  return { ok: true, admin, quote }
}

const actorOf = (a: PortalAdmin) => `${a.name} (Crazy Seal)`

function done(id: string, message?: string): ActionResult {
  revalidatePath(`/portal/admin/quotes/${id}`)
  revalidatePath('/portal/admin/quotes')
  return { ok: true, message }
}

export async function addQuoteNote(id: string, _prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const f = await staffQuote(id)
  if (!f.ok) return f
  const text = String(form.get('note') ?? '').trim().slice(0, 4000)
  if (!text) return { ok: false, error: 'Write a note first.' }
  await addQuoteEvent(id, 'note', text, { actor: actorOf(f.admin) })
  return done(id, 'Note added')
}

export interface OverrideInput {
  /** Percent off the full price, '' to keep the tier. */
  discountPct: string
  /** Freight amount in dollars, '' for none. */
  freight: string
  reason: string
}

export async function overrideQuotePrice(id: string, input: OverrideInput): Promise<ActionResult> {
  const f = await staffQuote(id)
  if (!f.ok) return f
  const { admin, quote } = f
  if (!isActive(quote)) return { ok: false, error: `This quote is ${quote.status}.` }
  const parse = (v: string, max: number) => {
    const s = String(v ?? '').replace(/[$,%\s]/g, '')
    if (!s) return null
    const n = Number(s)
    return Number.isFinite(n) && n >= 0 && n <= max ? n : NaN
  }
  const discountPct = parse(input?.discountPct, 99.99)
  const freight = parse(input?.freight, 1_000_000)
  if (Number.isNaN(discountPct)) return { ok: false, error: 'The discount is a percent from 0 to 99.' }
  if (Number.isNaN(freight)) return { ok: false, error: 'Freight is a dollar amount.' }
  if (discountPct == null && freight == null) return { ok: false, error: 'Enter a discount, a freight amount, or both.' }
  const reason = String(input?.reason ?? '').trim().slice(0, 500)
  if (!reason) return { ok: false, error: 'Say why (the buyer won’t see it).' }

  // How much a Sales rep can take off their own quotes is a setting (Admin → Pricing → Rules).
  // Its default, 99.99, is what the form already allowed.
  if (admin.role === 'sales_rep' && discountPct != null) {
    const settings = await getPricingSettings().catch(() => null)
    if (!settings) return { ok: false, error: 'Could not check the discount limit. Try again.' }
    if (discountPct > settings.rep_max_discount_pct) {
      return { ok: false, error: `Sales reps can discount up to ${settings.rep_max_discount_pct}%. Ask an Admin for a bigger discount.` }
    }
  }

  // The override and the prices it produces are saved together, and only if the quote is still
  // at the revision this form was opened on (repriceQuote).
  const override: PriceOverride = { discountPct, freight, reason, by: admin.email, at: new Date().toISOString() }
  // The override is saved in the same conditional update as the price made with it, so two staff
  // at once can't leave a price made with one override beside the other (or none) saved.
  try {
    const next = await repriceQuote(quote, {
      actor: actorOf(admin),
      staff: true,
      override,
      reason: `Staff price${discountPct != null ? `: ${discountPct}% off` : ''}${freight != null ? `${discountPct != null ? ',' : ':'} freight ${usd(freight)}` : ''}. ${reason}`,
    })
    return done(id, `Repriced: ${usd(next.total)}`)
  } catch (err) {
    return { ok: false, error: err instanceof QuoteError || err instanceof CheckoutNotClosed ? err.message : 'Couldn’t reprice.' }
  }
}

export async function clearQuoteOverride(id: string): Promise<ActionResult> {
  const f = await staffQuote(id)
  if (!f.ok) return f
  if (!f.quote.price_override) return { ok: true, message: 'No override' }
  if (!isActive(f.quote)) return { ok: false, error: `This quote is ${f.quote.status}.` }
  try {
    const next = await repriceQuote(f.quote, { actor: actorOf(f.admin), staff: true, override: null, reason: 'Staff price removed.' })
    return done(id, `Back to list pricing: ${usd(next.total)}`)
  } catch (err) {
    return { ok: false, error: err instanceof QuoteError || err instanceof CheckoutNotClosed ? err.message : 'Couldn’t reprice.' }
  }
}

export async function repriceQuoteAsStaff(id: string): Promise<ActionResult> {
  const f = await staffQuote(id)
  if (!f.ok) return f
  try {
    const next = await repriceQuote(f.quote, { actor: actorOf(f.admin), staff: true, reason: 'Repriced by staff.' })
    return done(id, `Repriced: ${usd(next.total)}`)
  } catch (err) {
    return { ok: false, error: err instanceof QuoteError || err instanceof CheckoutNotClosed ? err.message : 'Couldn’t reprice.' }
  }
}

async function close(id: string, status: 'lost' | 'cancelled', reason: string): Promise<ActionResult> {
  const f = await staffQuote(id)
  if (!f.ok) return f
  if (!isActive(f.quote)) return { ok: false, error: `This quote is already ${f.quote.status}.` }
  const why = reason.trim().slice(0, 500)
  if (status === 'lost' && !why) return { ok: false, error: 'Say why it was lost.' }
  const actor = actorOf(f.admin)
  // Its checkout closes first: the draft is deleted in Shopify, so the invoice link can't be paid,
  // and only then let go of. If the draft was just paid the quote is ordered now; if Shopify can't
  // delete it, nothing changes (try again).
  const ready = await closeCheckoutFirst(f.quote, { actor, reason: status === 'lost' ? 'marked lost' : 'cancelled' })
  if (!ready.ok) return { ok: false, error: ready.error }
  const quote = ready.quote
  if (!isActive(quote)) return { ok: false, error: 'This quote changed. Reload and try again.' }
  let update = createAdminClient()
    .from('quotes')
    .update({ status, lost_reason: status === 'lost' ? why : quote.lost_reason, invoice_url: null, updated_at: new Date().toISOString() })
    .eq('id', id)
    .in('status', ['open', 'checkout'])
  update = quote.shopify_draft_order_id ? update.eq('shopify_draft_order_id', quote.shopify_draft_order_id) : update.is('shopify_draft_order_id', null)
  const { data, error } = await update.select('id')
  if (error) return { ok: false, error: error.message }
  if (!data?.length) return { ok: false, error: 'This quote changed. Reload and try again.' }
  await addQuoteEvent(id, status, status === 'lost' ? `Marked lost: ${why}` : `Cancelled${why ? `: ${why}` : ''}`, { actor })
  return done(id, status === 'lost' ? 'Marked lost' : 'Cancelled')
}

export async function markQuoteLost(id: string, reason: string): Promise<ActionResult> {
  return close(id, 'lost', String(reason ?? ''))
}

export async function cancelQuote(id: string, reason: string): Promise<ActionResult> {
  return close(id, 'cancelled', String(reason ?? ''))
}

export async function reopenQuote(id: string): Promise<ActionResult> {
  const f = await staffQuote(id)
  if (!f.ok) return f
  if (f.quote.status !== 'lost' && f.quote.status !== 'cancelled') return { ok: false, error: 'Only a lost or cancelled quote can be reopened.' }
  // Only while it is still that status with no order: an order that arrived meanwhile keeps it ordered.
  const { data, error } = await createAdminClient()
    .from('quotes')
    .update({ status: 'open', updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('status', f.quote.status)
    .is('shopify_order_id', null)
    .select('id')
  if (error) return { ok: false, error: error.message }
  if (!data?.length) return { ok: false, error: 'This quote changed (an order may have arrived). Reload and try again.' }
  await addQuoteEvent(id, 'note', `Reopened (was ${f.quote.status})`, { actor: actorOf(f.admin) })
  return done(id, 'Reopened')
}

/**
 * Email the quote to the buyer again. A contractor's own portal quote is emailed as it always was
 * (its link, and its invoice if one is open): the contractor orders it from their portal, so no
 * checkout is opened for them here. Every other quote goes through the staff send (./send), the
 * same as the staff builder's Send: its open pay link, or a new one when there's none, and the
 * 72-hour price lock; a quote whose lock has ended isn't sent (Reprice and send does both).
 */
export async function resendQuoteLink(id: string): Promise<ActionResult> {
  const f = await staffQuote(id)
  if (!f.ok) return f
  if (f.quote.source === 'portal') {
    const sent = await emailQuoteToBuyer(f.quote)
    if (!sent) return { ok: false, error: 'The email didn’t send. Try again.' }
    await addQuoteEvent(id, 'reminder', `Quote link emailed again to ${f.quote.email}`, { actor: actorOf(f.admin), data: { manual: true } })
    return done(id, `Sent to ${f.quote.email}`)
  }
  const out = await sendQuoteToBuyer(f.quote, { actor: actorOf(f.admin), repId: repForAdmin(f.admin, await getRepRoster())?.id ?? null })
  revalidatePath(`/portal/admin/quotes/${id}`)
  revalidatePath('/portal/admin/quotes')
  if (!out.emailed) return { ok: false, error: out.message }
  return { ok: true, message: out.noPayLink ? `${out.message} ${out.noPayLink}` : out.message }
}

/** Staff open checkout for a quote that went to them (freight, terms, a failed checkout, missing details filled by phone). */
export async function createQuoteCheckout(id: string): Promise<ActionResult> {
  const f = await staffQuote(id)
  if (!f.ok) return f
  const started = new Date().toISOString()
  const actor = actorOf(f.admin)
  // A rep opening checkout on a website quote no rep has takes it, as Send does (its order is theirs).
  const take = await takeForRep(f.quote, repForAdmin(f.admin, await getRepRoster())?.id ?? null, actor)
  const result = await createCheckout(take.quote, { actor, staff: true })
  if (!result.ok) return { ok: false, error: result.error }
  if (result.reused) {
    const now = await getQuote(id)
    if (now) await tagReusedDraft(now, take.taggedDraft)
    // Staff now hold the buyer's own pay link to send them: its order gets the order confirmation
    // (confirmation.ts). A new draft's 'checkout' line says so itself (data.staff).
    await addQuoteEvent(id, 'note', `Create checkout: the open pay link went to ${f.admin.name} to send to the buyer`, { actor, data: { pay_link_to_staff: true } })
  }
  // Staff have acted on the buyer's request for a specialist, unless the buyer asked again meanwhile.
  const db = createAdminClient()
  const { data: again } = await db.from('quote_events').select('id, data').eq('quote_id', id).eq('kind', 'handoff').gte('at', started)
  if (!(again ?? []).some((e) => (e.data as { request?: string } | null)?.request === 'specialist')) {
    await db.from('quotes').update({ handoff: null }).eq('id', id).eq('handoff', 'specialist')
  }
  revalidatePath(`/portal/admin/quotes/${id}`)
  return { ok: true, message: result.reused ? 'Checkout already open for this revision' : 'Checkout created. Send the buyer the invoice link.' }
}

/** Links a Shopify order to the quote by hand (e.g. it was placed without the quote's checkout). */
export async function linkQuoteOrder(id: string, orderRef: string): Promise<ActionResult> {
  const f = await staffQuote(id)
  if (!f.ok) return f
  const { admin, quote } = f
  if (quote.shopify_order_id) return { ok: false, error: 'This quote already has an order.' }
  const ref = String(orderRef ?? '').trim()
  if (!ref) return { ok: false, error: 'Enter the order number, e.g. #1234.' }

  const db = createAdminClient()
  const digits = ref.replace(/^#/, '')
  type Order = { shopify_id: string; name: string; total_price: number | null; shopify_created_at: string | null; test: boolean | null; cancelled_at: string | null }
  const cols = 'shopify_id, name, total_price, shopify_created_at, test, cancelled_at'
  let order: Order | null = null
  for (const [col, value] of [
    ['name', `#${digits}`],
    ['name', ref],
    ['legacy_resource_id', digits],
    ['shopify_id', ref.startsWith('gid://') ? ref : `gid://shopify/Order/${digits}`],
  ] as const) {
    const { data } = await db.from('shopify_orders').select(cols).eq(col, value).is('deleted_at', null).limit(1).maybeSingle<Order>()
    if (data) {
      order = data
      break
    }
  }
  if (!order) return { ok: false, error: `No Shopify order ${ref} in the store copy yet. Refresh orders and try again.` }
  if (order.test) return { ok: false, error: `Order ${order.name} is a test order: it can’t be the order for a quote.` }
  if (order.cancelled_at) return { ok: false, error: `Order ${order.name} was cancelled in Shopify.` }
  const { data: other } = await db.from('quotes').select('number').eq('shopify_order_id', order.shopify_id).maybeSingle()
  if (other) return { ok: false, error: `Order ${order.name} is already linked to ${other.number}.` }
  // The quote's open invoice is deleted first: once the quote is ordered, an invoice left open in
  // Shopify could be paid on top of the order being linked. If Shopify can't delete it, nothing
  // is linked yet; if it was just paid, the quote is ordered by that payment now.
  const ready = await closeCheckoutFirst(quote, { actor: actorOf(admin), reason: `linking ${order.name} by hand` })
  if (!ready.ok) {
    if (ready.paid) return { ok: false, error: `${ready.error} Check whether ${order.name} is a second payment.` }
    if (ready.failed) return { ok: false, error: `The quote’s open invoice in Shopify couldn’t be deleted, so nothing was linked (it could still be paid on top of ${order.name}). Try again in a minute.` }
    return { ok: false, error: ready.error }
  }

  // The quote, its project and the history line, together (quote_link_order, 043).
  const summary = `Linked by hand to ${order.name}${order.total_price != null ? ` (${usd(Number(order.total_price))})` : ''}`
  const linked = await db.rpc('quote_link_order', { p_quote: id, p_order: order.shopify_id, p_actor: actorOf(admin), p_summary: summary, p_data: { name: order.name, total: order.total_price, linked_by: admin.email } })
  if (!linked.error) {
    if (linked.data === 'order_taken') return { ok: false, error: `Order ${order.name} is already linked to another quote.` }
    if (linked.data !== 'linked') return { ok: false, error: 'This quote changed. Reload and try again.' }
    return done(id, `Linked to ${order.name}`)
  }
  if (!['PGRST202', '42883'].includes(linked.error.code ?? '')) return { ok: false, error: linked.error.message }

  // Before migration 043: the same three writes, one after another.
  const { data: updated, error } = await db
    .from('quotes')
    .update({ ...NO_DRAFT, status: 'ordered', shopify_order_id: order.shopify_id, ordered_at: order.shopify_created_at ?? new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', id)
    .is('shopify_order_id', null)
    .is('shopify_draft_order_id', null)
    .select('id')
  if (error) return { ok: false, error: error.message }
  if (!updated?.length) return { ok: false, error: 'This quote changed. Reload and try again.' }
  await addQuoteEvent(id, 'ordered', summary, {
    actor: actorOf(admin),
    data: { shopify_order_id: order.shopify_id, name: order.name, total: order.total_price, manual: true },
  })
  if (quote.project_id) await linkOrderToProject(quote.project_id, order.shopify_id, admin.email)
  return done(id, `Linked to ${order.name}`)
}

/**
 * "Delete quote" (the bin by Buyer's page), for test quotes and mistakes: Admins and Developers
 * only (canDeleteQuotes). The quote is gone from the admin and the contractor portal with its
 * history (quote_events), and the buyer's link stops working. The same guards as a contractor's
 * Delete quote (deletePortalQuote): never an ordered quote, which stays on record with its order;
 * its open checkout is closed in Shopify first, so no invoice for it can be paid once it's gone
 * (if that draft was just paid, the quote is ordered now and stays; if Shopify can't close it,
 * nothing is deleted); and not while another request is opening its checkout. Unlike the portal,
 * a quote a contractor on terms asked us to invoice can go too: staff decide that one. A
 * contractor's quote leaves a line in their portal's Activity; staff notes about it keep its number.
 */
export async function deleteQuoteAsStaff(id: string): Promise<ActionResult> {
  const f = await staffQuote(id)
  if (!f.ok) return f
  const { admin, quote } = f
  if (!canDeleteQuotes(admin.role)) return { ok: false, error: 'Only Admins and Developers can delete a quote.' }
  if (quote.status === 'ordered' || quote.shopify_order_id) return { ok: false, error: 'An ordered quote stays on record with its order, so it can’t be deleted.' }

  const ready = await closeCheckoutFirst(quote, { actor: actorOf(admin), reason: 'deleting it' })
  if (!ready.ok) {
    revalidatePath(`/portal/admin/quotes/${id}`)
    return { ok: false, error: ready.paid ? `${ready.error} It stays on record with its order.` : ready.error }
  }
  const stale = new Date(Date.now() - CLAIM_MS).toISOString()
  const { data, error } = await createAdminClient()
    .from('quotes')
    .delete()
    .eq('id', id)
    .in('status', ['open', 'checkout', 'lost', 'cancelled'])
    .is('shopify_draft_order_id', null)
    .is('shopify_order_id', null)
    // Not while another request is opening its checkout (a fresh claim, with no draft yet).
    .or(`status.neq.checkout,checkout_at.is.null,checkout_at.lt."${stale}"`)
    .select('id')
  if (error) {
    console.error('[admin quotes] delete failed', error.message)
    return { ok: false, error: 'The quote couldn’t be deleted. Try again.' }
  }
  if (!data?.length) {
    revalidatePath(`/portal/admin/quotes/${id}`)
    return { ok: false, error: 'This quote changed, or its checkout is opening right now. Reload and try again.' }
  }

  const what = `${quote.number} (${roofSummary(quote.inputs)}, ${usd(quote.total)})`
  console.info(`[admin quotes] ${admin.email} deleted quote ${what}`)
  if (quote.contractor_id) {
    const first = admin.name.split(' ')[0] || admin.name
    await logContractorActivity(quote.contractor_id, {
      actorId: null,
      actorName: `${first} (Crazy Seal)`,
      actorRole: 'crazy_seal',
      entity: 'quotes',
      entityId: id,
      action: 'delete',
      summary: `${first} (Crazy Seal) deleted quote ${what}`,
    })
  }
  revalidatePath('/portal/admin/quotes')
  revalidatePath(`/portal/admin/quotes/${id}`)
  revalidatePath('/portal/quotes')
  revalidatePath(`/portal/quotes/${id}`)
  if (quote.project_id) revalidatePath(`/portal/projects/${quote.project_id}`)
  return { ok: true, message: `${quote.number} deleted` }
}

/** Tries again to close a Shopify draft the quote still points at (one Shopify couldn't delete before). */
export async function closeOldCheckout(id: string): Promise<ActionResult> {
  const f = await staffQuote(id)
  if (!f.ok) return f
  if (!f.quote.shopify_draft_order_id) return { ok: true, message: 'No checkout to close' }
  if (f.quote.invoice_url && f.quote.draft_revision === f.quote.revision && isActive(f.quote)) return { ok: false, error: 'This checkout is the current one. Reprice, mark lost or cancel the quote to close it.' }
  const result = await retireDraft(f.quote, { actor: actorOf(f.admin), reason: 'closed by staff' })
  if (result.kind === 'failed') return { ok: false, error: `Shopify still couldn’t delete it: ${result.error}` }
  if (result.kind === 'paid' && !result.settled) return { ok: false, error: `It was used as ${result.orderName}, which isn’t paid yet. The quote is marked ordered once Shopify shows it paid.` }
  return done(id, result.kind === 'paid' ? `It was paid: ordered as ${result.orderName}` : 'Old checkout closed')
}
