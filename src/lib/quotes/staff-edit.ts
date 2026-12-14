'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { requirePortalAdmin, type PortalAdmin } from '@/lib/portal/admin/auth'
import { getRepRoster, repForAdmin } from '@/lib/portal/admin/reps'
import { parseRoofInputs } from '@/lib/pricing/engine'
import { CheckoutNotClosed, QuoteError, repriceQuote, sameShipTo, updateBuyerInfo } from './create'
import { getQuote, toQuote } from './data'
import { addQuoteEvent } from './events'
import { cleanShipTo } from './public'
import { sendQuoteToBuyer } from './send'
import { samePrice, staffPriceFrom, type StaffPriceInput } from './staff-price'
import { isActive, isExpired, repSeesQuote, type QuoteRow } from './types'

/**
 * Edit before checkout and Send (Admin > Quotes > a quote): staff change a
 * quote they can open, from the staff builder, until it's paid, and send it.
 * A 'use server' module: only async functions are exported.
 *
 * updateStaffQuote:
 *   - The buyer's name, email, phone and company go through updateBuyerInfo,
 *     which closes the quote's checkout in Shopify first when the draft
 *     carries the old details.
 *   - A new roof, ship-to or staff price reprices it (repriceQuote with the
 *     changes, from the revision the builder opened): a new revision and a
 *     new 72-hour lock, and the old checkout closed first.
 *   - Notes, or the reason for an unchanged staff price, are staff-only and
 *     change nothing the buyer pays: saved on their own, with no new price
 *     and no new pay link.
 *   - With `send`, the quote goes to the buyer straight after (./send), with
 *     a new pay link when the old one was closed. A quote whose lock has
 *     ended is priced again first, so the email never promises a lock that
 *     has run out.
 *
 * sendStaffQuote: Send / Resend on the quote's page and the builder's "Try
 * the email again" (and, with `reprice`, Reprice and send for an ended lock).
 *
 * A Sales rep reaches the quotes they can open in the admin (repSeesQuote).
 * Contractors' own portal quotes are edited in their portal, not here.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const clip = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max)
const actorOf = (a: PortalAdmin) => `${a.name} (Crazy Seal)`

export interface StaffQuoteEdit {
  /** The revision the builder opened: changes made on an older one are refused. */
  fromRevision: number
  name: string
  email: string
  phone?: string | null
  company?: string | null
  inputs: unknown
  shipTo?: unknown
  notes?: string | null
  staffPrice?: StaffPriceInput | null
  send?: boolean
}

/**
 * What the save did: a new price (priceChanged, as `revision`), new buyer details, or only staff
 * words (notes, a reason). payLinkClosed: the pay link the buyer had stopped working.
 */
export type StaffQuoteEditResult =
  | {
      ok: true
      message: string
      changed: boolean
      priceChanged: boolean
      detailsChanged: boolean
      payLinkClosed: boolean
      revision: number
      /** With send: whether the email went (null without send). */
      sent: boolean | null
      /** With send: why no pay link went with it, or null when one did. */
      noPayLink: string | null
    }
  | { ok: false; error: string }

// Every answer that prices the roof, a hybrid's direct-to-deck part among them (the staff builder's
// ROOF_KEYS and the portal's sameAnswers): one left out here would be saved as "Nothing changed".
const ROOF_KEYS = ['application', 'installMethod', 'sqft', 'rvLengthFt', 'deckLengthFt', 'deckSqft', 'seamsFt', 'color'] as const
const sameInputs = (a: unknown, b: unknown) => {
  const x = parseRoofInputs(a)
  const y = parseRoofInputs(b)
  if ('error' in x || 'error' in y) return false
  return ROOF_KEYS.every((k) => (x[k] ?? null) === (y[k] ?? null))
}

type Found = { ok: true; admin: PortalAdmin; quote: QuoteRow; repId: string | null } | { ok: false; error: string }

/** The quote, for staff who can open it (a Sales rep: repSeesQuote). */
async function staffQuote(id: string): Promise<Found> {
  const admin = await requirePortalAdmin('quotes')
  const quote = await getQuote(String(id ?? ''))
  if (!quote) return { ok: false, error: 'Quote not found.' }
  const repId = repForAdmin(admin, await getRepRoster())?.id ?? null
  if (admin.role === 'sales_rep' && !repSeesQuote(quote, repId)) return { ok: false, error: 'This quote belongs to another rep.' }
  return { ok: true, admin, quote, repId }
}

function revalidate(id: string) {
  revalidatePath(`/portal/admin/quotes/${id}`)
  revalidatePath('/portal/admin/quotes')
  revalidatePath('/portal/admin/today')
}

/** An ended lock priced again by staff (repriceQuote), so what's sent holds. */
async function priceAgainIfEnded(quote: QuoteRow, actor: string): Promise<QuoteRow> {
  if (!isActive(quote) || !isExpired(quote)) return quote
  return repriceQuote(quote, { actor, staff: true, reason: 'Repriced to send it again: its price lock had ended.' })
}

export async function updateStaffQuote(id: string, input: StaffQuoteEdit): Promise<StaffQuoteEditResult> {
  const f = await staffQuote(id)
  if (!f.ok) return f
  const { admin, quote } = f
  if (quote.source === 'portal') return { ok: false, error: 'The contractor made this quote in their portal, so they change it there. Use Price override for a staff price.' }
  if (!isActive(quote) || quote.shopify_order_id) return { ok: false, error: quote.status === 'ordered' ? 'This quote is paid, so it can’t be changed.' : `This quote is ${quote.status}. Reopen it first.` }
  if (Number(input?.fromRevision) !== quote.revision) return { ok: false, error: 'This quote changed since you opened it (someone repriced or changed it). Reload to see it, then make your changes again.' }

  const inputs = parseRoofInputs(input?.inputs)
  if ('error' in inputs) return { ok: false, error: inputs.error }
  const name = clip(input?.name, 120)
  const email = clip(input?.email, 160).toLowerCase()
  const phone = clip(input?.phone, 40)
  const company = clip(input?.company, 160)
  const notes = clip(input?.notes, 3000)
  if (!name) return { ok: false, error: 'Add the buyer’s name.' }
  if (!EMAIL_RE.test(email)) return { ok: false, error: 'Add an email the quote can go to.' }
  if (phone && phone.replace(/\D/g, '').length < 10) return { ok: false, error: 'Check the phone number.' }
  const shipTo = cleanShipTo(input?.shipTo)
  if (shipTo?.zip && !/^\d{5}(-\d{4})?$/.test(shipTo.zip)) return { ok: false, error: 'The ship-to ZIP needs 5 digits.' }
  // The price an Admin set (discount and freight), kept as it is on the same roof, isn’t held to a Sales rep’s limit.
  const price = await staffPriceFrom(admin, input?.staffPrice, { keep: quote.price_override, sameRoof: sameInputs(inputs, quote.inputs) })
  if ('error' in price) return { ok: false, error: price.error }
  const samePriceNow = samePrice(price.override, quote.price_override)
  // An unchanged staff price keeps who set it and when; only a new reason is saved (below).
  const override = samePriceNow ? quote.price_override : price.override
  const newReason = samePriceNow && price.override && quote.price_override && price.override.reason !== quote.price_override.reason ? price.override.reason : null

  const actor = actorOf(admin)
  const detailsChanged = name !== quote.name || email !== quote.email || (phone || null) !== quote.phone || (company || null) !== quote.company
  const priceChanged = !sameInputs(inputs, quote.inputs) || !sameShipTo(shipTo, quote.ship_to) || !samePriceNow
  const notesChanged = (notes || null) !== quote.notes
  let current = quote
  try {
    if (detailsChanged) current = await updateBuyerInfo(current, { name, email, phone: phone || null, company: company || null }, actor)
    if (priceChanged) {
      current = await repriceQuote(current, {
        actor,
        staff: true,
        override,
        reason: 'Edited by staff.',
        changes: { inputs, shipTo, notes: notes || null, projectId: current.project_id, fromRevision: current.revision },
      })
    } else if (notesChanged || newReason) {
      // Staff-only words: saved without a new price, while the quote is still at the revision it
      // was read at. Not updated_at, so a checkout opening this moment isn't upset by it.
      const patch: Record<string, unknown> = {}
      if (notesChanged) patch.notes = notes || null
      if (newReason) patch.price_override = { ...current.price_override, reason: newReason }
      const { data, error } = await createAdminClient().from('quotes').update(patch).eq('id', current.id).eq('revision', current.revision).in('status', ['open', 'checkout']).select('*').maybeSingle()
      if (error) throw new QuoteError(error.message)
      if (!data) throw new QuoteError('This quote changed while you were working. Reload and try again.')
      current = toQuote(data as Record<string, unknown>)
      await addQuoteEvent(current.id, 'note', [notesChanged ? 'Staff notes changed' : null, newReason ? `Staff price reason changed: ${newReason}` : null].filter(Boolean).join('. '), { actor })
    }
  } catch (err) {
    revalidate(id)
    // The details may be saved already (and their pay link closed) when the new price then fails.
    const partly = current !== quote ? 'Their details were saved, but the rest wasn’t: ' : ''
    if (err instanceof QuoteError || err instanceof CheckoutNotClosed) return { ok: false, error: `${partly}${err.message}` }
    console.error('[admin quotes] edit failed', err)
    return { ok: false, error: partly ? `${partly}try again.` : 'The changes couldn’t be saved. Try again.' }
  }

  const changed = detailsChanged || priceChanged || notesChanged || Boolean(newReason)
  let sent: boolean | null = null
  let noPayLink: string | null = null
  let message = changed ? `Saved${priceChanged ? ` as revision ${current.revision}` : ''}.` : 'Nothing changed.'
  if (input?.send) {
    try {
      current = await priceAgainIfEnded(current, actor)
    } catch (err) {
      revalidate(id)
      if (err instanceof QuoteError || err instanceof CheckoutNotClosed) return { ok: false, error: `${changed ? 'Saved, but it' : 'It'} couldn’t be sent: ${err.message}` }
      throw err
    }
    const out = await sendQuoteToBuyer(current, { actor, repId: f.repId })
    sent = out.emailed
    noPayLink = out.noPayLink
    message = `${changed ? message : ''} ${out.message}${out.emailed && out.noPayLink ? ` ${out.noPayLink}` : ''}`.trim()
  }
  revalidate(id)
  return {
    ok: true,
    message,
    changed,
    priceChanged,
    detailsChanged,
    payLinkClosed: (detailsChanged || priceChanged) && Boolean(quote.shopify_draft_order_id),
    revision: current.revision,
    sent,
    noPayLink,
  }
}

export type StaffSendResult =
  | { ok: true; message: string; emailed: true; at: string; payUrl: string | null; noPayLink: string | null; expiresAt: string; total: number }
  | { ok: false; error: string; payUrl?: string | null; noPayLink?: string | null }

/**
 * Send, Resend, and (with `reprice`) Reprice and send. An ended lock isn't
 * sent as it is: without `reprice` the rep is told to reprice it first.
 */
export async function sendStaffQuote(id: string, opts: { reprice?: boolean } = {}): Promise<StaffSendResult> {
  const f = await staffQuote(id)
  if (!f.ok) return f
  const actor = actorOf(f.admin)
  let quote = f.quote
  if (quote.source === 'portal') return { ok: false, error: 'The contractor made this quote in their portal: use Email the link again.' }
  if (!isActive(quote)) return { ok: false, error: `This quote is ${quote.status}, so there’s nothing to send.` }
  if (isExpired(quote)) {
    if (!opts.reprice) return { ok: false, error: 'Its price lock has ended. Use Reprice and send, so the email doesn’t promise a price that has run out.' }
    try {
      quote = await priceAgainIfEnded(quote, actor)
    } catch (err) {
      revalidate(id)
      if (err instanceof QuoteError || err instanceof CheckoutNotClosed) return { ok: false, error: err.message }
      throw err
    }
  }
  const out = await sendQuoteToBuyer(quote, { actor, repId: f.repId })
  revalidate(id)
  if (!out.emailed) return { ok: false, error: out.message, payUrl: out.payUrl, noPayLink: out.noPayLink }
  return {
    ok: true,
    emailed: true,
    at: new Date().toISOString(),
    message: out.noPayLink ? `${out.message} ${out.noPayLink}` : out.message,
    payUrl: out.payUrl,
    noPayLink: out.noPayLink,
    expiresAt: out.quote.expires_at,
    total: out.quote.total,
  }
}
