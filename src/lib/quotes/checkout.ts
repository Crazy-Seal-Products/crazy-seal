import { after } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { shopifyAdminGraphql } from '@/lib/shopify/admin'
import { shipToComplete } from '@/lib/pricing/engine'
import { getPricingSettings } from '@/lib/pricing/settings'
import { HANDOFF_LABEL, MISSING_LABEL } from '@/lib/pricing/types'
import { getQuote, toQuote } from './data'
import { emailStaff } from './emails'
import { addQuoteEvent } from './events'
import { isActive, isExpired, type QuoteRow } from './types'
import { demoCompanyRefusal } from '@/lib/contractor/demo'

/**
 * Checkout for a quote: a Shopify draft order at the quote's own prices, whose
 * invoice link is where the buyer pays. The draft carries the custom
 * attribute cs_quote = <quote id>, so when the order arrives the
 * link_quote_order trigger (033_quotes.sql) marks the quote ordered and links
 * its project. One draft per revision: asking again for the same revision
 * reuses it. When Shopify fails, the quote goes to staff (handoff no_access)
 * and the lead inbox hears about it.
 *
 * Two clicks at once can't make two drafts: before asking Shopify, the quote
 * is claimed with a conditional update (status 'checkout' and checkout_at set,
 * no draft yet, only where nobody else holds it). The other click waits a few
 * seconds for that draft and reuses it, or is told checkout is already
 * opening. The draft is saved only if nothing changed the quote meanwhile;
 * otherwise it is deleted again.
 *
 * A draft is closed (closeCheckoutFirst / retireDraft) before anything makes
 * it out of date: a new revision, new buyer details, the quote closed or
 * linked to an order by hand, or (with close_expired_checkouts on) its offer
 * ending (closeEndedCheckouts). The quote forgets the draft only once Shopify
 * says it is deleted or gone. A draft that was paid makes the quote ordered
 * instead, and when Shopify can't delete one nothing changes: the quote keeps
 * its draft and invoice (no second checkout), and the change is tried again.
 */

const DRAFT_ORDER_CREATE = /* GraphQL */ `
  mutation QuoteDraftOrder($input: DraftOrderInput!) {
    draftOrderCreate(input: $input) {
      draftOrder {
        id
        name
        invoiceUrl
      }
      userErrors {
        field
        message
      }
    }
  }
`

interface DraftOrderCreateResult {
  draftOrderCreate: {
    draftOrder: { id: string; name: string; invoiceUrl: string | null } | null
    userErrors: Array<{ field: string[] | null; message: string }>
  }
}

const DRAFT_ORDER_STATUS = /* GraphQL */ `
  query QuoteDraftOrderStatus($id: ID!) {
    draftOrder(id: $id) {
      id
      name
      status
      order {
        id
        name
        createdAt
        displayFinancialStatus
        test
        cancelledAt
      }
    }
  }
`

interface DraftOrderStatusResult {
  draftOrder: {
    id: string
    name: string
    status: string
    order: { id: string; name: string; createdAt?: string | null; displayFinancialStatus?: string | null; test?: boolean | null; cancelledAt?: string | null } | null
  } | null
}

const DRAFT_ORDER_DELETE = /* GraphQL */ `
  mutation QuoteDraftOrderDelete($input: DraftOrderDeleteInput!) {
    draftOrderDelete(input: $input) {
      deletedId
      userErrors {
        field
        message
      }
    }
  }
`

interface DraftOrderDeleteResult {
  draftOrderDelete: { deletedId: string | null; userErrors: Array<{ field: string[] | null; message: string }> }
}

export type CheckoutResult = { ok: true; url: string; reused: boolean } | { ok: false; error: string; handedOff?: boolean; busy?: boolean }

/** The quote columns that point at its draft order, emptied once Shopify confirms the draft is closed. */
export const NO_DRAFT = { shopify_draft_order_id: null, invoice_url: null, draft_revision: null } as const

type ShopifyDraft = DraftOrderStatusResult['draftOrder']

async function draftStatus(draftId: string): Promise<ShopifyDraft> {
  return (await shopifyAdminGraphql<DraftOrderStatusResult>(DRAFT_ORDER_STATUS, { id: draftId })).draftOrder
}

async function deleteDraftInShopify(draftId: string): Promise<void> {
  const result = await shopifyAdminGraphql<DraftOrderDeleteResult>(DRAFT_ORDER_DELETE, { input: { id: draftId } })
  const errors = result.draftOrderDelete.userErrors
  if (errors.length) throw new Error(errors.map((e) => e.message).join('; '))
}

/** The draft was completed (its invoice was used): it can't be deleted or paid again. */
const isPaid = (d: NonNullable<ShopifyDraft>) => Boolean(d.order) || d.status === 'COMPLETED'

/**
 * Its order is one that closes a quote, as link_quote_order (043, 049) has it: paid (or
 * authorized, or partly refunded), not a test order, not cancelled. A completed draft whose order
 * is still pending payment doesn't.
 */
const orderSettles = (o: NonNullable<NonNullable<ShopifyDraft>['order']>) =>
  ['PAID', 'AUTHORIZED', 'PARTIALLY_REFUNDED'].includes(String(o.displayFinancialStatus ?? '').toUpperCase()) && !o.test && !o.cancelledAt

/** Links an order to the quote's project the way link_quote_order does: the order on the project, the project moved to Ordered. */
export async function linkOrderToProject(projectId: string, shopifyOrderId: string, linkedBy: string): Promise<void> {
  const db = createAdminClient()
  await db.from('contractor_project_orders').upsert({ project_id: projectId, shopify_order_id: shopifyOrderId, linked_by: linkedBy }, { onConflict: 'project_id,shopify_order_id', ignoreDuplicates: true })
  await db.from('contractor_projects').update({ stage: 'ordered', updated_at: new Date().toISOString() }).eq('id', projectId).in('stage', ['lead', 'quoted', 'won'])
}

/**
 * Shopify says the quote's draft was completed before its order reached the
 * store copy. If that order settles (paid, not a test, not cancelled), the
 * quote is ordered now, with that order (link_quote_order then finds it
 * already linked); if the quote already has another order, staff are told the
 * buyer may have paid twice. Otherwise (payment pending, a test order) the
 * quote is left as it is, still pointing at the draft so no second invoice
 * opens beside it, for link_quote_order to close once Shopify shows the order
 * paid. True when the quote is ordered by it.
 */
async function recordPaidDraft(quote: QuoteRow, draft: NonNullable<ShopifyDraft>, opts: { actor: string; reason: string }): Promise<boolean> {
  const db = createAdminClient()
  const order = draft.order
  if (!order) {
    await addQuoteEvent(quote.id, 'checkout', `Shopify says draft ${draft.name} was paid (found while ${opts.reason}). Its order will link when it arrives.`, { actor: opts.actor, data: { draft_order_id: draft.id } })
    return false
  }
  if (!orderSettles(order)) {
    const how = order.test ? 'a test order' : order.cancelledAt ? 'cancelled' : `${String(order.displayFinancialStatus ?? 'not paid').toLowerCase().replace(/_/g, ' ')}`
    await addQuoteEvent(
      quote.id,
      'checkout',
      `Shopify draft ${draft.name} was completed as ${order.name} (found while ${opts.reason}), which Shopify shows as ${how}, so the quote isn't marked ordered and nothing was changed. It will be once Shopify shows the order paid; or link it by hand.`,
      { actor: 'Shopify', data: { draft_order_id: draft.id, shopify_order_id: order.id, name: order.name, financial_status: order.displayFinancialStatus ?? null, test: Boolean(order.test) } },
    )
    return false
  }
  const now = new Date().toISOString()
  const { data } = await db
    .from('quotes')
    .update({ status: 'ordered', shopify_order_id: order.id, ordered_at: order.createdAt ?? now, ...NO_DRAFT, updated_at: now })
    .eq('id', quote.id)
    .is('shopify_order_id', null)
    .select('id, project_id')
    .maybeSingle()
  if (data) {
    await addQuoteEvent(quote.id, 'ordered', `Ordered as ${order.name}: Shopify draft ${draft.name} was paid (found while ${opts.reason}).`, {
      actor: 'Shopify',
      data: { shopify_order_id: order.id, name: order.name, draft_order_id: draft.id },
    })
    // As link_quote_order does when the order reaches the store copy (which then finds it linked).
    if (order.createdAt && quote.expires_at && Date.parse(order.createdAt) > Date.parse(quote.expires_at)) {
      await addQuoteEvent(quote.id, 'checkout', `${order.name} was paid after the quote's offer ended. Check the price before it ships.`, {
        actor: 'Shopify',
        data: { shopify_order_id: order.id, expires_at: quote.expires_at, paid_after_offer: true },
      })
    }
    if (data.project_id) await linkOrderToProject(String(data.project_id), order.id, 'quote')
    return true
  }
  const { data: current } = await db.from('quotes').select('shopify_order_id').eq('id', quote.id).maybeSingle()
  if (current?.shopify_order_id !== order.id) {
    await addQuoteEvent(quote.id, 'duplicate_order', `Shopify draft ${draft.name} was also paid, as ${order.name}. Check whether the buyer paid twice.`, {
      actor: 'Shopify',
      data: { shopify_order_id: order.id, name: order.name, draft_order_id: draft.id },
    })
  }
  await db.from('quotes').update({ ...NO_DRAFT, updated_at: now }).eq('id', quote.id).eq('shopify_draft_order_id', draft.id)
  return true
}

/** paid: the draft was completed; `settled` when its order is paid and the quote is ordered by it now. */
export type RetireResult = { kind: 'closed' } | { kind: 'paid'; orderName: string; settled: boolean } | { kind: 'failed'; error: string }

/**
 * Closes the quote's Shopify draft: paid already, the quote is marked ordered
 * with its order; otherwise it is deleted in Shopify. Only once Shopify says
 * the draft is gone are the quote's draft columns cleared (where they still
 * point at it), and a quote at checkout goes back to open. If Shopify can't
 * delete it, nothing on the quote changes: it keeps its draft and invoice, so
 * the change can be tried again and the invoice is never left payable with
 * nothing pointing at it. A failure is recorded and staff are emailed (once a
 * half hour), never thrown.
 */
export async function retireDraft(quote: QuoteRow, opts: { actor: string; reason: string }): Promise<RetireResult> {
  const draftId = quote.shopify_draft_order_id
  if (!draftId) return { kind: 'closed' }
  const data = { draft_order_id: draftId, revision: quote.draft_revision, reason: opts.reason }
  let draft: ShopifyDraft = null
  try {
    draft = await draftStatus(draftId)
    if (draft && isPaid(draft)) {
      const settled = await recordPaidDraft(quote, draft, opts)
      return { kind: 'paid', orderName: draft.order?.name ?? draft.name, settled }
    }
    if (draft) await deleteDraftInShopify(draftId)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    // Another request may have closed it, or the buyer paid it, while this one asked.
    const again = await draftStatus(draftId).catch(() => undefined)
    if (again && isPaid(again)) {
      const settled = await recordPaidDraft(quote, again, opts)
      return { kind: 'paid', orderName: again.order?.name ?? again.name, settled }
    }
    if (again !== null) {
      console.error(`[quotes] closing draft ${draftId} for ${quote.number} failed`, message)
      await addQuoteEvent(
        quote.id,
        'checkout',
        `Shopify draft ${draftId} couldn’t be deleted (${message.slice(0, 300)}), so nothing was changed (${opts.reason}) and the quote keeps its invoice. Try again; if this keeps happening, delete the draft in Shopify first.`,
        { actor: opts.actor, data: { ...data, error: message.slice(0, 500), retire_failed: true } },
      )
      await emailStaffOnce(quote, 'A quote’s Shopify invoice couldn’t be deleted', `Shopify draft ${draftId} couldn’t be deleted (${opts.reason}), so nothing was changed and its invoice can still be paid. If this keeps happening, delete the draft in Shopify.`)
      return { kind: 'failed', error: message }
    }
    draft = null
  }
  // A quote at checkout goes back to open (one whose status changed meanwhile, say to ordered, is
  // left as it is); a closed quote's lingering draft (Close old checkout) just goes.
  let clear = createAdminClient()
    .from('quotes')
    .update({ ...NO_DRAFT, ...(quote.status === 'checkout' ? { status: 'open' } : {}), updated_at: new Date().toISOString() })
    .eq('id', quote.id)
    .eq('shopify_draft_order_id', draftId)
  if (quote.status === 'checkout') clear = clear.eq('status', 'checkout')
  await clear
  await addQuoteEvent(
    quote.id,
    'checkout',
    draft ? `Checkout closed (${opts.reason}): Shopify draft ${draft.name} deleted, so its invoice link no longer works.` : `Checkout closed (${opts.reason}). Its Shopify draft was already gone.`,
    { actor: opts.actor, data },
  )
  return { kind: 'closed' }
}

/** Staff get one email per quote per half hour about a checkout that couldn’t be closed. */
async function emailStaffOnce(quote: QuoteRow, headline: string, detail: string): Promise<void> {
  const since = new Date(Date.now() - 30 * 60_000).toISOString()
  const { data } = await createAdminClient().from('quote_events').select('id, data').eq('quote_id', quote.id).eq('kind', 'checkout').gte('at', since)
  const failures = (data ?? []).filter((e) => (e.data as { retire_failed?: boolean } | null)?.retire_failed)
  if (failures.length > 1) return
  await emailStaff(quote, headline, detail)
}

/** paid: the draft was just paid (the quote is ordered now). failed: Shopify couldn't delete it (nothing changed). Neither: the quote changed meanwhile. */
export type CloseFirst = { ok: true; quote: QuoteRow } | { ok: false; error: string; paid?: boolean; failed?: boolean }

/**
 * Before a change that makes the quote's draft out of date (a reprice, new
 * buyer details, saving changes or deleting it in the portal, closing the
 * quote, linking an order by hand, ordering on terms, an ended offer): the
 * draft is closed in Shopify first (retireDraft). Returns the quote as it now
 * is, with no draft (back to open if it was at checkout), or why the change
 * can't go ahead: the draft was just paid (the quote is ordered now), or
 * Shopify couldn't delete it (nothing changed; try again).
 */
export async function closeCheckoutFirst(quote: QuoteRow, opts: { actor: string; reason: string }): Promise<CloseFirst> {
  if (!quote.shopify_draft_order_id) return { ok: true, quote }
  const result = await retireDraft(quote, opts)
  if (result.kind === 'paid')
    return {
      ok: false,
      paid: true,
      error: result.settled
        ? `This quote was just paid in Shopify (${result.orderName}), so it’s ordered now.`
        : `Its invoice was just used in Shopify (${result.orderName}), but the order isn’t paid yet, so nothing was changed. The quote is marked ordered once Shopify shows it paid.`,
    }
  if (result.kind === 'failed') return { ok: false, failed: true, error: 'Its Shopify invoice couldn’t be closed, so nothing was changed. Try again in a minute.' }
  const fresh = await getQuote(quote.id)
  if (!fresh || fresh.shopify_draft_order_id) return { ok: false, error: 'This quote changed while you were working. Reload and try again.' }
  return { ok: true, quote: fresh }
}

/**
 * With "Close invoices when the offer ends" on (Admin → Pricing → Rules,
 * close_expired_checkouts; off by default, when an invoice stays payable as it
 * always has), the live offer is the only time a quote's price can be paid: a
 * quote whose offer has ended has its checkout closed (closeCheckoutFirst).
 * Shopify has no expiry on a draft's invoice, so this runs whenever the site
 * is busy with quotes (sweepEndedCheckoutsSoon, at most once a minute per
 * server) and from the daily follow-up job. A draft Shopify couldn't delete
 * is tried again on the next run; with `skipRecentFailures` (the page-load
 * sweep, which can run every minute) not until half an hour after it failed,
 * so it neither fills the quote's history nor holds up newer ones. Returns how
 * many it closed. Callers check the setting.
 */
export async function closeEndedCheckouts(now = Date.now(), limit = 25, opts: { skipRecentFailures?: boolean } = {}): Promise<number> {
  const db = createAdminClient()
  const { data, error } = await db
    .from('quotes')
    .select('*')
    .in('status', ['open', 'checkout'])
    .is('shopify_order_id', null)
    .lte('expires_at', new Date(now).toISOString())
    .not('shopify_draft_order_id', 'is', null)
    .order('expires_at')
    .limit(opts.skipRecentFailures ? limit * 4 : limit)
  if (error) throw new Error(`quotes: ${error.message}`)
  let rows = (data ?? []) as Record<string, unknown>[]
  if (opts.skipRecentFailures && rows.length) {
    const since = new Date(now - 30 * 60_000).toISOString()
    const { data: failed } = await db.from('quote_events').select('quote_id, data').in('quote_id', rows.map((r) => String(r.id))).eq('kind', 'checkout').gte('at', since)
    const recent = new Set(((failed ?? []) as { quote_id: string; data: { retire_failed?: boolean } | null }[]).filter((e) => e.data?.retire_failed).map((e) => e.quote_id))
    rows = rows.filter((r) => !recent.has(String(r.id)))
  }
  let closed = 0
  for (const row of rows.slice(0, limit)) {
    const quote = toQuote(row)
    if (!isExpired(quote, now)) continue
    const result = await closeCheckoutFirst(quote, { actor: 'Offer ended', reason: 'the offer ended before the invoice was paid' })
    if (result.ok) closed++
  }
  return closed
}

let lastSweep = 0
/** With close_expired_checkouts on, closes ended offers' checkouts after this response, at most once a minute per server. */
export function sweepEndedCheckoutsSoon(): void {
  const now = Date.now()
  if (now - lastSweep < 60_000) return
  lastSweep = now
  try {
    after(async () => {
      try {
        const on = await getPricingSettings().then((st) => st.close_expired_checkouts, () => false)
        if (on) await closeEndedCheckouts(Date.now(), 25, { skipRecentFailures: true })
      } catch (err) {
        console.error('[quotes] closing ended checkouts failed', err)
      }
    })
  } catch (err) {
    // Outside a request (a script or a test): nothing to run after.
    lastSweep = 0
    console.error('[quotes] sweep not scheduled', err)
  }
}

/** A draft that never reached the quote (nobody was given its link): deleted in Shopify, best effort. */
async function dropUnsavedDraft(quote: Pick<QuoteRow, 'id' | 'number' | 'revision'>, draftId: string, opts: { actor: string; reason: string }): Promise<void> {
  const data = { draft_order_id: draftId, revision: quote.revision, reason: opts.reason }
  try {
    await deleteDraftInShopify(draftId)
    await addQuoteEvent(quote.id, 'checkout', `A new Shopify draft was deleted again (${opts.reason}).`, { actor: opts.actor, data })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error(`[quotes] deleting unsaved draft ${draftId} for ${quote.number} failed`, message)
    await addQuoteEvent(quote.id, 'checkout', `A new Shopify draft couldn’t be deleted (${opts.reason}): ${message.slice(0, 300)}. Nobody was given its link; delete draft ${draftId} in Shopify.`, {
      actor: opts.actor,
      data: { ...data, error: message.slice(0, 500) },
    })
  }
}

const money = (n: number) => ({ amount: n.toFixed(2), currencyCode: 'USD' })

/**
 * The tags a staff quote's order carries so it counts the way reps' own Shopify drafts do (the
 * Sales reps page credits a rep with orders tagged with their name, and reads "Dealer",
 * "Commercial" and "Residential" as the kind of sale): the rep's name, and the kind. Only quotes
 * staff made (source 'admin') and website quotes a rep took by sending them: a contractor's own
 * portal order isn't a rep's sale.
 */
export async function staffOrderTags(q: Pick<QuoteRow, 'source' | 'rep_id' | 'audience' | 'inputs'>): Promise<string[]> {
  // A website quote a rep sent (and so took: rep_id set) is their sale too.
  if (q.source !== 'admin' && !(q.source === 'builder' && q.rep_id)) return []
  const tags: string[] = []
  if (q.rep_id) {
    const { data } = await createAdminClient().from('sales_reps').select('name').eq('id', q.rep_id).maybeSingle()
    const name = data?.name ? String(data.name).trim() : ''
    if (name && !/[,\n]/.test(name)) tags.push(name)
  }
  if (q.audience === 'contractor') tags.push('Dealer')
  else if (q.inputs.application === 'commercial') tags.push('Commercial')
  else if (q.inputs.application === 'residential') tags.push('Residential')
  return tags
}

const TAGS_ADD = /* GraphQL */ `
  mutation QuoteDraftTagsAdd($id: ID!, $tags: [String!]!) {
    tagsAdd(id: $id, tags: $tags) {
      node {
        id
      }
      userErrors {
        message
      }
    }
  }
`

/**
 * Adds tags to a draft already made (a website quote a rep took by sending it, whose buyer had
 * opened checkout before): its order carries them as a new draft's would. Best effort: false, and
 * logged, when Shopify refuses or can't be reached.
 */
export async function addDraftTags(draftId: string, tags: string[]): Promise<boolean> {
  if (!tags.length) return true
  try {
    const data = await shopifyAdminGraphql<{ tagsAdd: { userErrors: { message: string }[] } }>(TAGS_ADD, { id: draftId, tags })
    if (data.tagsAdd.userErrors.length) throw new Error(data.tagsAdd.userErrors.map((e) => e.message).join('; '))
    return true
  } catch (err) {
    console.error(`[quotes] tagging draft ${draftId} failed`, err)
    return false
  }
}

function draftInput(q: QuoteRow, extraTags: string[] = []): Record<string, unknown> {
  const [firstName, ...rest] = (q.ship_to?.name || q.name).trim().split(/\s+/)
  const input: Record<string, unknown> = {
    email: q.email,
    note: `Crazy Seal quote ${q.number} (revision ${q.revision})`,
    tags: ['quote', q.number, ...extraTags],
    // cs_quote_rev: which revision's prices this invoice carries, so the order that pays it can be
    // checked against the quote as it stands then (link_quote_order, 043_quote_rules.sql).
    customAttributes: [
      { key: 'cs_quote', value: q.id },
      { key: 'cs_quote_rev', value: String(q.revision) },
    ],
    lineItems: q.lines.map((l) => ({ variantId: l.variant_id, quantity: l.quantity, priceOverride: money(l.unit_price) })),
  }
  if (shipToComplete(q.ship_to)) {
    const s = q.ship_to!
    const state = (s.state ?? '').trim().toUpperCase()
    input.shippingAddress = {
      firstName: firstName || undefined,
      lastName: rest.join(' ') || undefined,
      company: s.company || q.company || undefined,
      address1: s.street,
      address2: s.street2 || undefined,
      city: s.city,
      ...(/^[A-Z]{2}$/.test(state) ? { provinceCode: state } : {}),
      zip: s.zip,
      countryCode: 'US',
    }
  }
  if (q.shipping_total === 0) input.shippingLine = { title: 'Free shipping', priceWithCurrency: money(0) }
  else if (q.shipping === 'freight' && q.shipping_total != null) input.shippingLine = { title: 'Freight', priceWithCurrency: money(q.shipping_total) }
  return input
}

/** Why this quote can't go to checkout yet, or null when it can. Staff may check out a handed-off quote. */
export function checkoutBlocker(q: QuoteRow, opts: { staff?: boolean } = {}, now = Date.now()): string | null {
  if (!isActive(q)) return `This quote is ${q.status}.`
  if (!q.lines.length) return 'This quote has no materials.'
  if (isExpired(q, now)) return 'These prices have expired. Refresh them first.'
  if (q.missing.length) return `Add your ${q.missing.map((m) => MISSING_LABEL[m].toLowerCase()).join(' and ')} first.`
  if (q.handoff && !opts.staff) {
    if (q.handoff === 'freight') return 'This order ships freight, so a Crazy Seal specialist will quote the freight and send your invoice.'
    if (q.handoff === 'terms') return 'Crazy Seal will invoice you for this order.'
    return 'A Crazy Seal specialist is finishing this quote and will send your invoice.'
  }
  if (opts.staff && q.shipping === 'freight' && q.shipping_total == null) return 'Add the freight amount first (Price override).'
  return null
}

/** How long an unfinished claim holds a quote before another checkout may take it over. */
export const CLAIM_MS = 2 * 60_000
/** A click that finds checkout already opening looks again this many times, this far apart. */
const CLAIM_TRIES = 8
const CLAIM_WAIT_MS = 750

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** The invoice link of a draft made from the quote's current revision, if it has one. */
function currentInvoice(q: QuoteRow): string | null {
  return q.shopify_draft_order_id && q.invoice_url && q.draft_revision === q.revision ? q.invoice_url : null
}

/** Another request is making this quote's draft right now (claimed, no draft yet, not stale). */
function claimHeld(q: QuoteRow, now = Date.now()): boolean {
  return q.status === 'checkout' && !q.shopify_draft_order_id && Boolean(q.checkout_at) && Date.parse(q.checkout_at!) > now - CLAIM_MS
}

/**
 * Claims the quote for making its draft: status 'checkout', checkout_at and
 * updated_at = the claim time, only while it is still this revision, has no
 * draft, and nobody else holds a fresh claim. Returns the claimed quote, or
 * null when another request got there first.
 */
async function claimForCheckout(q: QuoteRow): Promise<QuoteRow | null> {
  const claimAt = new Date().toISOString()
  const stale = new Date(Date.now() - CLAIM_MS).toISOString()
  const claim = () =>
    createAdminClient()
      .from('quotes')
      .update({ status: 'checkout', checkout_at: claimAt, updated_at: claimAt })
      .eq('id', q.id)
      .eq('revision', q.revision)
      .is('shopify_draft_order_id', null)
  // The three ways a quote is free to claim, each its own conditional update, tried in turn (at
  // most one can match, and once one has, the others can't). They are not one update with an
  // or() filter: PostgREST also applies an or() to the rows an update returns, and a quote that
  // was just claimed is no longer "open, unclaimed or stale", so that update claims the quote and
  // then answers with no row, which reads here as "someone else has it".
  const free = [
    () => claim().eq('status', 'open'),
    () => claim().eq('status', 'checkout').is('checkout_at', null),
    () => claim().eq('status', 'checkout').lt('checkout_at', stale),
  ]
  for (const attempt of free) {
    const { data, error } = await attempt().select('*').maybeSingle()
    if (error) throw new Error(`quotes claim: ${error.message}`)
    if (data) return toQuote(data as Record<string, unknown>)
  }
  return null
}

/** A handoff written by a failed checkout never replaces a buyer's request for a specialist. */
const NOT_SPECIALIST = 'handoff.is.null,handoff.neq.specialist'

/**
 * Gives the claim back (checkout_at as it was before) when no draft came of it. With a handoff in
 * `extra`, a quote whose buyer asked for a specialist meanwhile keeps that handoff.
 */
async function releaseClaim(claimed: QuoteRow, before: QuoteRow, extra: Record<string, unknown> = {}): Promise<QuoteRow | null> {
  const release = (patch: Record<string, unknown>, handoff: 'any' | 'not_specialist' | 'specialist') => {
    let q = createAdminClient()
      .from('quotes')
      .update({ status: 'open', checkout_at: before.checkout_at, ...patch, updated_at: new Date().toISOString() })
      .eq('id', claimed.id)
      .eq('status', 'checkout')
      .eq('checkout_at', claimed.checkout_at!)
      .is('shopify_draft_order_id', null)
    if (handoff === 'not_specialist') q = q.or(NOT_SPECIALIST)
    if (handoff === 'specialist') q = q.eq('handoff', 'specialist')
    return q.select('*').maybeSingle()
  }
  if (!('handoff' in extra)) {
    const { data } = await release(extra, 'any')
    return data ? toQuote(data as Record<string, unknown>) : null
  }
  let { data } = await release(extra, 'not_specialist')
  // Only a quote whose buyer asked for a specialist meanwhile is given back without the handoff.
  if (!data) {
    const rest = { ...extra }
    delete rest.handoff
    ;({ data } = await release(rest, 'specialist'))
  }
  return data ? toQuote(data as Record<string, unknown>) : null
}

export async function createCheckout(quote: QuoteRow, opts: { actor: string; staff?: boolean }): Promise<CheckoutResult> {
  // A View as demo's quote (src/lib/contractor/demo.ts) never reaches Shopify, from the portal or its buyer link.
  const demo = await demoCompanyRefusal(quote.contractor_id)
  if (demo) return { ok: false, error: demo }
  const db = createAdminClient()
  let current: QuoteRow = quote
  let claimed: QuoteRow | null = null
  for (let attempt = 0; attempt < CLAIM_TRIES && !claimed; attempt++) {
    if (attempt) {
      await sleep(CLAIM_WAIT_MS)
      const fresh = await getQuote(quote.id)
      if (!fresh) return { ok: false, error: 'Quote not found.' }
      current = fresh
    }
    const blocked = checkoutBlocker(current, { staff: opts.staff })
    if (blocked) return { ok: false, error: blocked }

    const invoice = currentInvoice(current)
    if (invoice) {
      if (current.status !== 'checkout') {
        await db.from('quotes').update({ status: 'checkout', checkout_at: current.checkout_at ?? new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', current.id).eq('status', 'open')
      }
      return { ok: true, url: invoice, reused: true }
    }
    if (current.shopify_draft_order_id) {
      // A draft that can't be reused (an older revision's, or one being closed) is closed in Shopify first.
      const reason = current.draft_revision !== current.revision ? `it was for revision ${current.draft_revision ?? '?'}; the quote is now revision ${current.revision}` : 'it was being closed'
      const closed = await closeCheckoutFirst(current, { actor: opts.actor, reason })
      if (!closed.ok) {
        if (closed.paid) return { ok: false, error: 'This quote has already been paid.' }
        if (!closed.failed) continue
        return { ok: false, error: 'This quote’s previous checkout couldn’t be closed just now. Try again in a minute.' }
      }
      current = closed.quote
    }
    if (claimHeld(current)) continue
    try {
      claimed = await claimForCheckout(current)
    } catch (err) {
      console.error(`[quotes] checkout claim for ${current.number} failed`, err)
      return { ok: false, error: 'We couldn’t open checkout just now. Try again.' }
    }
  }
  if (!claimed) {
    return { ok: false, busy: true, error: 'Checkout is already being opened for this quote. Wait a few seconds, then try again.' }
  }
  const before = current

  let draft: { id: string; name: string; invoiceUrl: string | null } | null = null
  let failure: string | null = null
  try {
    const tags = await staffOrderTags(claimed).catch((err) => {
      console.error(`[quotes] order tags for ${claimed!.number}`, err)
      return [] as string[]
    })
    const data = await shopifyAdminGraphql<DraftOrderCreateResult>(DRAFT_ORDER_CREATE, { input: draftInput(claimed, tags) })
    const errors = data.draftOrderCreate.userErrors
    if (errors.length) failure = errors.map((e) => e.message).join('; ')
    else draft = data.draftOrderCreate.draftOrder
    if (!failure && !draft?.invoiceUrl) failure = 'Shopify returned no invoice link.'
  } catch (err) {
    failure = err instanceof Error ? err.message : String(err)
  }

  if (failure || !draft?.invoiceUrl) {
    console.error(`[quotes] checkout for ${claimed.number} failed`, failure)
    // A draft Shopify made without an invoice link isn't usable: don't leave it behind.
    if (draft?.id) await dropUnsavedDraft(claimed, draft.id, { actor: opts.actor, reason: 'Shopify gave it no invoice link' })
    const released = await releaseClaim(claimed, before, { handoff: 'no_access' })
    let handed = released
    if (!handed) {
      const { data } = await db
        .from('quotes')
        .update({ handoff: 'no_access', updated_at: new Date().toISOString() })
        .eq('id', claimed.id)
        .in('status', ['open', 'checkout'])
        .or(NOT_SPECIALIST)
        .select('*')
        .maybeSingle()
      handed = data ? toQuote(data as Record<string, unknown>) : ((await getQuote(claimed.id)) ?? { ...claimed, handoff: 'no_access' as const })
    }
    await addQuoteEvent(claimed.id, 'handoff', `Checkout couldn’t be opened in Shopify, so the quote went to staff (${HANDOFF_LABEL.no_access}).`, {
      actor: opts.actor,
      data: { error: (failure ?? '').slice(0, 500) },
    })
    await emailStaff(handed, 'Checkout failed: send this buyer an invoice', `Shopify said: ${failure ?? 'no response'}. Create the checkout from the admin, or invoice them in Shopify.`)
    return {
      ok: false,
      handedOff: true,
      error: opts.staff ? `Shopify refused the draft order: ${failure}` : 'We couldn’t open checkout just now. A Crazy Seal specialist has your quote and will send your invoice shortly.',
    }
  }

  // Saved only while this request still holds the claim and nothing else changed the quote
  // (a reprice, new buyer details, cancelling it); otherwise the draft is stale and goes.
  const now = new Date().toISOString()
  const { data: saved, error } = await db
    .from('quotes')
    .update({
      shopify_draft_order_id: draft.id,
      invoice_url: draft.invoiceUrl,
      draft_revision: claimed.revision,
      status: 'checkout',
      checkout_at: now,
      updated_at: now,
    })
    .eq('id', claimed.id)
    .eq('revision', claimed.revision)
    .eq('status', 'checkout')
    .eq('checkout_at', claimed.checkout_at!)
    .eq('updated_at', claimed.updated_at)
    .is('shopify_draft_order_id', null)
    .select('id')
  if (error || !saved?.length) {
    if (error) console.error(`[quotes] saving draft ${draft.id} on ${claimed.number} failed`, error.message)
    await dropUnsavedDraft(claimed, draft.id, {
      actor: opts.actor,
      reason: error ? 'it couldn’t be saved on the quote' : 'the quote changed while checkout was opening',
    })
    await releaseClaim(claimed, before)
    return { ok: false, error: error ? 'We couldn’t open checkout just now. Try again.' : 'This quote changed while checkout was opening. Reload the page and try again.' }
  }
  await addQuoteEvent(claimed.id, 'checkout', `Checkout opened: Shopify draft ${draft.name} for revision ${claimed.revision}`, {
    actor: opts.actor,
    // staff: opened by staff (Send, Create checkout), who hold its pay link: confirmation.ts reads it.
    data: { draft_order_id: draft.id, draft_name: draft.name, revision: claimed.revision, ...(opts.staff ? { staff: true } : {}) },
  })
  return { ok: true, url: draft.invoiceUrl, reused: false }
}
