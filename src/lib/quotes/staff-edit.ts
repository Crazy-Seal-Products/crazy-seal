'use server'

import { revalidatePath } from 'next/cache'
import { requirePortalAdmin, type PortalAdmin } from '@/lib/portal/admin/auth'
import { getRepRoster, repForAdmin } from '@/lib/portal/admin/reps'
import { parseRoofInputs } from '@/lib/pricing/engine'
import { CheckoutNotClosed, QuoteError, repriceQuote, sameShipTo, updateBuyerInfo } from './create'
import { getQuote } from './data'
import { cleanShipTo } from './public'
import { sendQuoteToBuyer } from './send'
import { samePrice, staffPriceFrom, type StaffPriceInput } from './staff-price'
import { isActive, repSeesQuote } from './types'

/**
 * Edit before checkout (Admin > Quotes > a quote > Edit): staff change a
 * quote they can open, from the staff builder, until it's paid. A 'use
 * server' module: only async functions are exported.
 *
 *   - The buyer's name, email, phone and company go through updateBuyerInfo,
 *     which closes the quote's checkout in Shopify first when the draft
 *     carries the old details.
 *   - A new roof, ship-to, notes or staff price reprices it (repriceQuote with
 *     the changes, from the revision the builder opened): a new revision and
 *     a new 72-hour lock, and the old checkout closed first.
 *   - With `send`, the new quote goes to the buyer straight after (./send),
 *     with a new pay link: the one they had stopped working.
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

export type StaffQuoteEditResult = { ok: true; message: string; changed: boolean; sent: boolean | null } | { ok: false; error: string }

const sameInputs = (a: unknown, b: unknown) => {
  const x = parseRoofInputs(a)
  const y = parseRoofInputs(b)
  if ('error' in x || 'error' in y) return false
  return x.application === y.application && x.installMethod === y.installMethod && x.sqft === y.sqft && x.rvLengthFt === y.rvLengthFt && x.seamsFt === y.seamsFt && x.color === y.color
}

export async function updateStaffQuote(id: string, input: StaffQuoteEdit): Promise<StaffQuoteEditResult> {
  const admin = await requirePortalAdmin('quotes')
  const quote = await getQuote(String(id ?? ''))
  if (!quote) return { ok: false, error: 'Quote not found.' }
  if (admin.role === 'sales_rep' && !repSeesQuote(quote, repForAdmin(admin, await getRepRoster())?.id ?? null)) return { ok: false, error: 'This quote belongs to another rep.' }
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
  const price = await staffPriceFrom(admin, input?.staffPrice)
  if ('error' in price) return { ok: false, error: price.error }
  // An unchanged staff price keeps who set it and why.
  const override = samePrice(price.override, quote.price_override) ? quote.price_override : price.override

  const actor = actorOf(admin)
  const detailsChanged = name !== quote.name || email !== quote.email || (phone || null) !== quote.phone || (company || null) !== quote.company
  const priceChanged = !sameInputs(inputs, quote.inputs) || !sameShipTo(shipTo, quote.ship_to) || (notes || null) !== quote.notes || override !== quote.price_override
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
    }
  } catch (err) {
    revalidatePath(`/portal/admin/quotes/${id}`)
    if (err instanceof QuoteError || err instanceof CheckoutNotClosed) return { ok: false, error: err.message }
    console.error('[admin quotes] edit failed', err)
    return { ok: false, error: 'The changes couldn’t be saved. Try again.' }
  }

  const changed = detailsChanged || priceChanged
  let sent: boolean | null = null
  let message = changed ? `Saved${priceChanged ? ` as revision ${current.revision}` : ''}.` : 'Nothing changed.'
  if (input?.send) {
    const out = await sendQuoteToBuyer(current, { actor })
    sent = out.emailed
    message = `${changed ? message : ''} ${out.message}`.trim()
  }
  revalidatePath(`/portal/admin/quotes/${id}`)
  revalidatePath('/portal/admin/quotes')
  return { ok: true, message, changed, sent }
}
