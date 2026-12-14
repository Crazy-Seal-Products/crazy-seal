// Fakes swapped in while the quote-checkout replay runs Crazy Seal's real quote code, and the test's
// helpers: the database, Shopify's draft orders, Gmail, the admin and portal sign-ins, the price
// list loader, a contractor's order count and Next's cache; a clock the test moves (the offer's 72
// hours, the checkout claim's 2 minutes); and link_quote_order (supabase/migrations/049_quote_order_fixes.sql)
// in JavaScript, since the replay has no Postgres. quote-checkout.sql-check.mjs runs the trigger's
// own SQL in PGlite against the same cases.
import { randomUUID } from 'node:crypto'
import { createFakeDb } from '../fake-supabase.mjs'
import { fakeFunctions } from '../../../../tests/helpers.mjs'

// ---------------------------------------------------------------- the clock
// new Date() and Date.now() read the test's clock, which moves 1 ms per read so two writes never
// share an updated_at (the checkout's save compares it). advance(ms) jumps ahead.
const RealDate = Date
const clock = { t: RealDate.parse('2026-12-01T15:00:00.000Z') }
class ClockDate extends RealDate {
  constructor(...args) {
    if (args.length) super(...args)
    else super(clock.t++)
  }
  static now() {
    return clock.t++
  }
}
globalThis.Date = ClockDate
export const advance = (ms) => {
  clock.t += ms
}
export const HOUR = 3_600_000

// ---------------------------------------------------------------- the database
// The column defaults in 033_quotes.sql the code relies on and a quote number. PostgREST's or()
// (claimForCheckout's terms, the Needs staff list's nested ones) is ../fake-supabase.mjs's.
let numbers = 1000
export function newDb() {
  const db = createFakeDb({
    tables: {
      quotes: [],
      quote_events: [],
      shopify_orders: [],
      contractors: [],
      contractor_activity: [],
      contractor_projects: [],
      contractor_project_orders: [],
      sales_reps: [],
      pricing_settings: [
        {
          id: true, offer_discount_pct: 10, offer_hours: 72, free_shipping_under: 3500, free_shipping_over: 750, capture_phone_at: 1000, capture_address_at: 3500, reminder_hours: 24, auto_reoffer: true, public_builder_live: true,
          rep_max_discount_pct: 99.99, account_terms_admin_only: false, close_expired_checkouts: false,
        },
      ],
      outbox: [],
      rate_limits: [],
    },
    // The Postgres functions from main's migrations (the outbox, rate limits, quote_handoff with 049's
    // handoffs, quote_link_order), as tests/helpers.mjs plays them.
    functions: fakeFunctions(),
  })
  let eventId = 0
  db.hooks.before.push(({ table, op, query }) => {
    const now = new Date().toISOString()
    if (table === 'quotes' && op === 'insert')
      query.payload = query.payload.map((r) => ({
        number: `Q-${++numbers}`, checkout_at: null, handoff: null, shopify_draft_order_id: null, invoice_url: null, draft_revision: null,
        shopify_order_id: null, ordered_at: null, reminder_sent_at: null, reoffered_at: null, viewed_at: null, lost_reason: null,
        price_override: null, proposal: null, created_at: now, updated_at: now, missing: [], ...r,
      }))
    if (table === 'quote_events' && op === 'insert') query.payload = query.payload.map((r) => ({ id: ++eventId, at: now, ...r }))
    // 039_outbox.sql's column defaults (as tests/helpers.mjs fills them).
    if (table === 'outbox' && (op === 'insert' || op === 'upsert'))
      query.payload = query.payload.map((r) => ({ status: 'pending', attempts: 0, max_attempts: 10, next_attempt_at: now, locked_until: null, last_error: null, result: null, sent_at: null, created_at: now, updated_at: now, ...r }))
  })
  return db
}

// src/lib/supabase/admin.ts
export const createAdminClient = () => globalThis.__cs.db

// ---------------------------------------------------------------- Shopify
// Draft orders as Shopify holds them. shop.refuse makes draftOrderCreate answer a userError;
// shop.deleteFails makes draftOrderDelete fail. pay(draftId) is the buyer paying its invoice.
export function newShop() {
  return { drafts: [], orders: [], refuse: null, deleteFails: false }
}

// src/lib/shopify/admin.ts
export async function shopifyAdminGraphql(query, variables) {
  const shop = globalThis.__cs.shop
  shop.calls = (shop.calls ?? 0) + 1
  if (/draftOrderCreate/.test(query)) {
    if (shop.beforeCreate) await shop.beforeCreate()
    if (shop.refuse) return { draftOrderCreate: { draftOrder: null, userErrors: [{ field: null, message: shop.refuse }] } }
    const n = shop.drafts.length + 1
    const draft = {
      id: `gid://shopify/DraftOrder/${n}`, name: `#D${n}`, invoiceUrl: `https://crazyseal.myshopify.com/invoices/draft-${n}`,
      status: 'OPEN', order: null, deleted: false, input: structuredClone(variables.input),
    }
    shop.drafts.push(draft)
    return { draftOrderCreate: { draftOrder: { id: draft.id, name: draft.name, invoiceUrl: draft.invoiceUrl }, userErrors: [] } }
  }
  if (/QuoteDraftOrderStatus/.test(query)) {
    const d = shop.drafts.find((x) => x.id === variables.id && !x.deleted)
    return { draftOrder: d ? { id: d.id, name: d.name, status: d.status, order: d.order } : null }
  }
  if (/draftOrderDelete/.test(query)) {
    if (shop.beforeDelete) await shop.beforeDelete(variables.input.id)
    if (shop.deleteFails) throw new Error('fake: Shopify timed out')
    const d = shop.drafts.find((x) => x.id === variables.input.id && !x.deleted)
    // Assumed, as Shopify's admin works: a draft that was paid (completed) can't be deleted.
    if (d && d.status !== 'OPEN') return { draftOrderDelete: { deletedId: null, userErrors: [{ field: ['id'], message: 'Draft order has been completed and can’t be deleted' }] } }
    if (d) d.deleted = true
    return { draftOrderDelete: { deletedId: d ? d.id : null, userErrors: [] } }
  }
  // Tags added to a draft already made (send.ts takeForRep, tagReusedDraft). shop.tagsDown: Shopify refuses.
  if (/tagsAdd/.test(query)) {
    if (shop.tagsDown) return { tagsAdd: { node: null, userErrors: [{ message: 'Throttled (fake)' }] } }
    const d = shop.drafts.find((x) => x.id === variables.id)
    if (!d) return { tagsAdd: { node: null, userErrors: [{ message: 'Draft order not found' }] } }
    d.input.tags = [...new Set([...(d.input.tags ?? []), ...variables.tags])]
    return { tagsAdd: { node: { id: d.id }, userErrors: [] } }
  }
  // The order confirmation's second link (src/lib/quotes/order-links.ts, read by
  // src/lib/orders/shopify-status.ts): Shopify's order status page for an order the fake holds.
  if (/query OrderStatusPage\b/.test(query)) {
    const o = shop.orders.find((x) => x.id === variables.id)
    // shop.noStatusPage: Shopify answers without one (its API down or slow).
    return { order: o ? { id: o.id, statusPageUrl: shop.noStatusPage ? null : `https://crazyseal.myshopify.com/orders/status/${o.id.split('/').pop()}` } : null }
  }
  throw new Error('fake: the replay only fakes draft orders and order status pages')
}

/**
 * The buyer pays a draft's invoice in Shopify: the draft completes and becomes an order.
 * `financialStatus` 'PENDING' plays a payment that hasn't gone through yet; `test` a test order.
 */
export function pay(draftId, { financialStatus = 'PAID', test = false } = {}) {
  const shop = globalThis.__cs.shop
  const d = shop.drafts.find((x) => x.id === draftId)
  if (!d || d.deleted) throw new Error(`fake Shopify: invoice ${draftId} no longer exists`)
  if (d.status !== 'OPEN') throw new Error(`fake Shopify: invoice ${draftId} was already paid`)
  const n = 1000 + shop.orders.length + 1
  const total = d.input.lineItems.reduce((s, l) => s + Number(l.priceOverride.amount) * l.quantity, 0)
  const order = { id: `gid://shopify/Order/${n}`, name: `#${n}`, customAttributes: d.input.customAttributes, total: Math.round(total * 100) / 100, createdAt: new Date().toISOString(), financialStatus, test }
  shop.orders.push(order)
  d.status = 'COMPLETED'
  d.order = { id: order.id, name: order.name, createdAt: order.createdAt, displayFinancialStatus: financialStatus, test, cancelledAt: null }
  return order
}

/** Live (unpaid, undeleted) drafts in Shopify: invoices that can still be paid. */
export const liveDrafts = () => globalThis.__cs.shop.drafts.filter((d) => !d.deleted && d.status === 'OPEN')

// ---------------------------------------------------------------- link_quote_order in JavaScript
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const pushEvent = (db, q, kind, summary, data) => {
  const events = db.rows('quote_events')
  events.push({ id: events.length + 1000, at: new Date().toISOString(), quote_id: q.id, kind, actor: 'Shopify', summary, data })
}

/** link_quote_order as supabase/migrations/049_quote_order_fixes.sql has it, run for the row NEW written to shopify_orders. */
export function linkQuoteOrder(db, NEW) {
  if (!Array.isArray(NEW.custom_attributes)) return
  const attr = (key) => NEW.custom_attributes.find((a) => a && typeof a === 'object' && !Array.isArray(a) && a.key === key)?.value ?? null
  const ref = attr('cs_quote')
  if (ref == null || !UUID_RE.test(ref)) return
  // A test order is not a purchase.
  if (NEW.test) return
  const quotes = db.rows('quotes')
  const q = quotes.find((r) => r.id.toLowerCase() === ref.toLowerCase())
  if (!q) return
  const now = new Date().toISOString()
  const paid = (o) => ['PAID', 'AUTHORIZED', 'PARTIALLY_REFUNDED'].includes(String(o.financial_status ?? '').toUpperCase())
  if (NEW.cancelled_at != null || NEW.deleted_at != null) {
    if (q.shopify_order_id !== NEW.shopify_id) return
    const how = NEW.deleted_at != null ? 'deleted' : 'cancelled'
    const alt = db
      .rows('shopify_orders')
      .filter(
        (o) =>
          o.shopify_id !== NEW.shopify_id && o.deleted_at == null && o.cancelled_at == null && !o.test && paid(o) && Array.isArray(o.custom_attributes) &&
          o.custom_attributes.some((a) => a?.key === 'cs_quote' && a?.value === q.id) && !quotes.some((x) => x.shopify_order_id === o.shopify_id),
      )
      .sort((a, b) => String(a.shopify_created_at ?? '￿').localeCompare(String(b.shopify_created_at ?? '￿')))[0]
    if (alt) {
      Object.assign(q, { shopify_order_id: alt.shopify_id, ordered_at: alt.shopify_created_at ?? now, updated_at: now })
      pushEvent(db, q, 'ordered', `Order ${NEW.name ?? ''} was ${how} in Shopify, so the quote is now ordered as ${alt.name ?? 'its other paid order'}.`, { shopify_order_id: alt.shopify_id, name: alt.name, replaces: NEW.shopify_id })
      if (q.project_id) {
        const links = db.rows('contractor_project_orders')
        if (!links.some((l) => l.project_id === q.project_id && l.shopify_order_id === alt.shopify_id)) links.push({ project_id: q.project_id, shopify_order_id: alt.shopify_id, linked_by: 'quote' })
      }
    } else {
      Object.assign(q, { status: 'cancelled', shopify_order_id: null, ordered_at: null, shopify_draft_order_id: null, invoice_url: null, draft_revision: null, lost_reason: `Its Shopify order ${NEW.name ?? NEW.shopify_id} was ${how}`, updated_at: now })
      pushEvent(db, q, 'order_cancelled', `Order ${NEW.name ?? ''} was ${how} in Shopify, so the quote is cancelled. Reopen it if the buyer should be able to order again.`, {
        shopify_order_id: NEW.shopify_id, name: NEW.name, cancelled_at: NEW.cancelled_at ?? null, deleted_at: NEW.deleted_at ?? null,
      })
    }
    return
  }
  if (q.shopify_order_id === NEW.shopify_id) return
  const other = quotes.find((r) => r.shopify_order_id === NEW.shopify_id && r.id !== q.id)
  if (q.shopify_order_id != null || other) {
    if (!db.rows('quote_events').some((e) => e.quote_id === q.id && e.kind === 'duplicate_order' && e.data?.shopify_order_id === NEW.shopify_id))
      pushEvent(db, q, 'duplicate_order', `Another order arrived for this quote: ${NEW.name ?? 'an order'}${other ? ` (already linked to ${other.number})` : ''}. Check whether the buyer paid twice.`, {
        shopify_order_id: NEW.shopify_id, name: NEW.name, total: NEW.total_price,
      })
    return
  }
  // Not paid yet: noted once per state, linked when Shopify says it is paid (the trigger runs again).
  if (!paid(NEW)) {
    const reason = `unpaid:${NEW.financial_status ?? ''}`
    if (!db.rows('quote_events').some((e) => e.quote_id === q.id && e.kind === 'order_unmatched' && e.data?.shopify_order_id === NEW.shopify_id && e.data?.reason === reason))
      pushEvent(db, q, 'order_unmatched', `Order ${NEW.name ?? ''} names this quote, but Shopify shows it as ${String(NEW.financial_status ?? 'not paid').toLowerCase().replace(/_/g, ' ')}, so the quote is not marked ordered yet. It will be once Shopify shows it paid; or link it by hand.`, {
        shopify_order_id: NEW.shopify_id, name: NEW.name, total: NEW.total_price, financial_status: NEW.financial_status ?? null, reason,
      })
    return
  }
  // Paid: a different revision or amount is noted for staff, and doesn't stop the close.
  let note = ''
  const paidRev = attr('cs_quote_rev')
  if (/^[0-9]{1,9}$/.test(String(paidRev ?? '')) && Number(paidRev) !== q.revision) note += ` It paid the invoice for revision ${paidRev}; the quote is now revision ${q.revision}.`
  const qLines = (Array.isArray(q.lines) ? q.lines : []).reduce((sum, l) => sum + (typeof l?.line_total === 'number' ? l.line_total : 0), 0)
  const orderLines = NEW.subtotal_price ?? (NEW.total_price != null ? Number(NEW.total_price) - Number(NEW.total_tax ?? 0) - Number(NEW.total_shipping ?? 0) : null)
  if (orderLines != null && qLines > 0 && Math.abs(Number(orderLines) - qLines) > 0.01) note += ` Its items came to $${Number(orderLines).toFixed(2)}, which differs from the quote's ($${qLines.toFixed(2)}).`
  // UPDATE quotes SET status = 'ordered', ... WHERE id = q_id AND shopify_order_id IS NULL
  Object.assign(q, { status: 'ordered', shopify_order_id: NEW.shopify_id, ordered_at: NEW.shopify_created_at ?? now, updated_at: now })
  pushEvent(db, q, 'ordered', `Ordered as ${NEW.name ?? 'a Shopify order'}${note ? `.${note} Check the amount.` : ''}`, {
    shopify_order_id: NEW.shopify_id, name: NEW.name, total: NEW.total_price, items: orderLines, paid_revision: paidRev, quote_revision: q.revision, quote_items: qLines, mismatch: note !== '',
  })
  if (q.expires_at && NEW.shopify_created_at && Date.parse(NEW.shopify_created_at) > Date.parse(q.expires_at))
    pushEvent(db, q, 'checkout', `${NEW.name ?? 'The order'} was paid after the quote's offer ended. Check the price before it ships.`, { shopify_order_id: NEW.shopify_id, expires_at: q.expires_at, paid_after_offer: true })
  if (q.project_id) {
    const links = db.rows('contractor_project_orders')
    if (!links.some((l) => l.project_id === q.project_id && l.shopify_order_id === NEW.shopify_id))
      links.push({ project_id: q.project_id, shopify_order_id: NEW.shopify_id, linked_by: 'quote' })
    const p = db.rows('contractor_projects').find((x) => x.id === q.project_id && ['lead', 'quoted', 'won'].includes(x.stage))
    if (p) Object.assign(p, { stage: 'ordered', updated_at: now })
  }
}

/**
 * An order reaches shopify_orders (a webhook or the admin refresh): the row is written, then the
 * trigger runs (AFTER INSERT OR UPDATE OF custom_attributes, deleted_at, cancelled_at; the upsert
 * sets them all).
 */
export function orderArrives(order, { cancelled = false } = {}) {
  const db = globalThis.__cs.db
  const rows = db.rows('shopify_orders')
  const values = {
    shopify_id: order.id, name: order.name, total_price: order.total, custom_attributes: structuredClone(order.customAttributes ?? []),
    shopify_created_at: order.createdAt, cancelled_at: cancelled ? new Date().toISOString() : null, test: Boolean(order.test), financial_status: order.financialStatus ?? 'PAID',
  }
  let row = rows.find((r) => r.shopify_id === order.id)
  if (row) Object.assign(row, values)
  else rows.push((row = { id: randomUUID(), deleted_at: null, ...values }))
  linkQuoteOrder(db, row)
  return row
}

/** orders/delete: markShopifyDeleted sets deleted_at, and the trigger runs on that update. */
export function orderDeleted(order) {
  const db = globalThis.__cs.db
  const row = db.rows('shopify_orders').find((r) => r.shopify_id === order.id)
  row.deleted_at = new Date().toISOString()
  linkQuoteOrder(db, row)
}

// ---------------------------------------------------------------- Gmail
// src/lib/email/gmail.ts
// src/lib/email/gmail.ts's refusal of an address that can't be delivered to (the outbox stops retrying it).
export class UndeliverableEmailError extends Error {}
// globalThis.__cs.mailDown: Gmail refuses every email (the send fails, nothing is delivered).
export async function sendEmail(message) {
  if (globalThis.__cs.mailDown) throw new Error('Gmail is down (fake)')
  ;(globalThis.__cs.mail ??= []).push(message)
  return { messageId: `fake-${globalThis.__cs.mail.length}` }
}

// ---------------------------------------------------------------- sign-ins
// src/lib/portal/admin/auth.ts: the staff member signed in is globalThis.__cs.admin.
export async function requirePortalAdmin() {
  return globalThis.__cs.admin
}
export async function getPortalAdmin() {
  return globalThis.__cs.admin ?? null
}
// The sections the signed-in admin can open: globalThis.__cs.sections, or every one.
export async function getAdminSections() {
  return globalThis.__cs.sections ?? ['today', 'orders', 'customers', 'leads', 'sales_reps', 'quotes', 'pricing', 'view_as', 'contractors']
}
export async function adminCan(section) {
  return (await getAdminSections()).includes(section)
}
// src/lib/portal/admin/reps.ts (only a Sales rep's quotes are checked against the roster). The
// signed-in admin's rep is globalThis.__cs.rep (a sales_reps row), when a test gives one.
export async function getRepRoster() {
  const rep = globalThis.__cs.rep
  return { reps: rep ? [{ id: rep.id, name: rep.name, staffEmail: rep.staff_email ?? null, monthlyGoal: null, active: true }] : [], stored: true }
}
export function repForAdmin() {
  const rep = globalThis.__cs.rep
  return rep ? { id: rep.id, name: rep.name, staffEmail: rep.staff_email ?? null, monthlyGoal: null, active: true } : null
}
// src/lib/contractor/guard.ts: the portal's signed-in viewer is globalThis.__cs.viewer.
export async function portalAction() {
  const viewer = globalThis.__cs.viewer
  return viewer ? { ok: true, viewer } : { ok: false, error: 'Your session ended. Sign in again.' }
}
export async function requirePortal() {
  return globalThis.__cs.viewer
}

// ---------------------------------------------------------------- pricing
// src/lib/pricing/load.ts: the real settings row (pricing_settings in the fake database) and the
// 2027 price list, with a stand-in catalog laid out like docs/pricing/engine-check.mjs's.
const opt = (name, size, color) => [{ name, value: size }, ...(color ? [{ name: 'Color', value: color }] : [])]
const v = (id, size, color, price, sizeOption = 'Container Size') => ({
  id, title: [size, color].filter(Boolean).join(' / '), price, image: null, availableForSale: true,
  selectedOptions: size ? opt(sizeOption, size, color) : [{ name: 'Color', value: color }], descriptionHtml: null,
})
const product = (handle, title, variants, options) => ({ handle, title, featuredImage: null, options, variants })
const SIZE_COLOR = [{ name: 'Container Size', values: [] }, { name: 'Color', values: ['White', 'Gray', 'Tan'] }]
export const CATALOG = {
  'crazy-seal': product('crazy-seal', 'Crazy Seal', [v('gid://shopify/ProductVariant/1', '5 Gallon', 'White', 1125), v('gid://shopify/ProductVariant/2', '3 Gallon', 'White', 675), v('gid://shopify/ProductVariant/3', '1 Gallon', 'White', 225)], SIZE_COLOR),
  'crazy-patch': product('crazy-patch', 'Crazy Patch', [v('gid://shopify/ProductVariant/4', '1 Gallon', 'White', 225)], SIZE_COLOR),
  'crazy-caulk': product('crazy-caulk', 'Crazy Caulk', [v('gid://shopify/ProductVariant/5', '1 Tube', 'White', 25)], SIZE_COLOR),
  'crazy-clean': product('crazy-clean', 'Crazy Clean', [v('gid://shopify/ProductVariant/6', '1 Gallon', 'Clear', 45)], [{ name: 'Container Size', values: [] }, { name: 'Color', values: ['Clear'] }]),
  'crazy-tape': product('crazy-tape', 'Crazy Tape', [v('gid://shopify/ProductVariant/7', '25 FT Roll', 'White', 88, 'Quantity')], [{ name: 'Quantity', values: [] }, { name: 'Color', values: ['White'] }]),
}
export async function loadPricing() {
  const { getPricingSettings } = await import('@/lib/pricing/settings')
  const { buildPriceMap } = await import('@/lib/pricing/engine')
  const settings = await getPricingSettings()
  return { settings, tiers: [], priceBook: [], catalog: CATALOG, prices: buildPriceMap(CATALOG, [], settings.price_list) }
}
// The browser's pricing (the staff builder's preview), shaped as the real clientPricing returns it.
export function clientPricing(ctx, buyer) {
  return {
    catalog: ctx.catalog, prices: ctx.prices, priceList: ctx.settings.price_list, tiers: [], settings: ctx.settings,
    audience: buyer.audience, contractorTierId: buyer.contractorTierId ?? null, orderCount: buyer.orderCount ?? null, paymentTerms: buyer.paymentTerms ?? null,
  }
}
// src/lib/pricing/order-count.ts
export async function contractorOrderCount() {
  return 0
}

// ---------------------------------------------------------------- next/cache
export function revalidatePath() {}
export function revalidateTag() {}
