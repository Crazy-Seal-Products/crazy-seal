import { createAdminClient } from '@/lib/supabase/admin'
import { overLimit, type RateRule } from '@/lib/security/rate-limit'
import { fetchAndUpsertOrder } from '@/lib/shopify/sync'
import { orderPageUrl } from './links'
import { separateBoxesNoticeText } from './notice'
import { shopifyStatusPageUrl } from './shopify-status'
import { boxesOf, deliverySummary, isDone, lastExpectedDelivery, liveShipments, separateBoxesNoticeApplies, shipmentsFromFulfillments, type DeliverySummary, type Shipment } from './shipments'

/**
 * One order as its customer sees it: on their order page (/order-status/<id>/),
 * and, in short, in the website assistant's answers. Read from the local copy
 * of Shopify; nothing here shows the customer's email, phone or full address.
 */

export interface CustomerOrderItem {
  title: string
  variant: string | null
  quantity: number
  total: number | null
  /** Units not shipped yet. */
  unshipped: number
}

export interface CustomerOrderView {
  shopifyId: string
  legacyId: string
  name: string
  placedAt: string | null
  cancelled: boolean
  payment: { status: string | null; label: string; balanceDue: number | null }
  currency: string
  /**
   * subtotal is the items at their own prices and discounts what came off, so the lines add up;
   * when they can't be made to (a discount split unusually), subtotal is Shopify's (after
   * discounts) and discountsIncluded says how much came off inside it.
   */
  totals: { subtotal: number | null; discounts: number | null; discountsIncluded: number | null; shipping: number | null; tax: number | null; total: number | null; refunded: number | null }
  items: CustomerOrderItem[]
  /** The boxes (boxesOf: not cancelled, split boxes merged), oldest first. */
  shipments: Shipment[]
  summary: DeliverySummary
  /** Just enough to recognise the delivery: the name and the town. */
  shipTo: { name: string | null; place: string | null } | null
  syncedAt: string | null
}

const PAYMENT_LABEL: Record<string, string> = {
  PAID: 'Paid',
  PARTIALLY_PAID: 'Partly paid',
  PENDING: 'Payment pending',
  AUTHORIZED: 'Payment approved',
  PARTIALLY_REFUNDED: 'Paid, partly refunded',
  REFUNDED: 'Refunded',
  VOIDED: 'Payment cancelled',
  EXPIRED: 'Payment expired',
}

export function paymentLabel(status: string | null | undefined): string {
  if (!status) return 'Not recorded'
  return PAYMENT_LABEL[status.toUpperCase()] ?? status.toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())
}

const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null)

interface Row {
  shopify_id: string
  legacy_resource_id: string
  name: string
  shopify_created_at: string | null
  processed_at: string | null
  cancelled_at: string | null
  financial_status: string | null
  fulfillment_status: string | null
  currency: string | null
  subtotal_price: number | string | null
  total_discounts: number | string | null
  total_shipping: number | string | null
  total_tax: number | string | null
  total_price: number | string | null
  current_total_price: number | string | null
  total_refunded: number | string | null
  total_outstanding: number | string | null
  shipping_address: { name?: string | null; firstName?: string | null; city?: string | null; provinceCode?: string | null; province?: string | null } | null
  fulfillments: unknown
  synced_at: string | null
}

const COLS =
  'shopify_id, legacy_resource_id, name, shopify_created_at, processed_at, cancelled_at, financial_status, fulfillment_status, currency, subtotal_price, total_discounts, total_shipping, total_tax, total_price, current_total_price, total_refunded, total_outstanding, shipping_address, fulfillments, synced_at'

async function readOrder(legacyId: string): Promise<Row | null> {
  const { data, error } = await createAdminClient().from('shopify_orders').select(COLS).eq('legacy_resource_id', legacyId).is('deleted_at', null).maybeSingle()
  if (error) throw new Error(`shopify_orders: ${error.message}`)
  return (data as Row | null) ?? null
}

/** How old the copy may be before the order page asks Shopify again. */
const LIVE_AFTER_MS = 10 * 60_000
/** How long the page waits for Shopify before showing the copy as it is. */
const LIVE_WAIT_MS = 4_000
/** Orders older than this aren't refreshed: they've long since arrived. */
const LIVE_MAX_AGE_MS = 120 * 86_400_000

/**
 * True when the page should ask Shopify for this order's latest before
 * showing it: something is still on its way, and the copy is more than ten
 * minutes old. Only where the site is deployed: a local run of the site reads
 * the production database, and a page view there shouldn't write to it.
 */
function wantsLiveRefresh(row: Row, now: number): boolean {
  if (!process.env.VERCEL) return false
  if (row.cancelled_at) return false
  const placed = Date.parse(row.shopify_created_at ?? '')
  if (Number.isFinite(placed) && now - placed > LIVE_MAX_AGE_MS) return false
  const synced = Date.parse(row.synced_at ?? '')
  if (Number.isFinite(synced) && now - synced < LIVE_AFTER_MS) return false
  const shipments = liveShipments(shipmentsFromFulfillments(row.fulfillments))
  const settled = (row.fulfillment_status ?? '').toUpperCase() === 'FULFILLED' && shipments.length > 0 && shipments.every((s) => isDone(s.stage))
  return !settled
}

async function refreshed(row: Row): Promise<Row> {
  try {
    const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), LIVE_WAIT_MS))
    const fetched = await Promise.race([fetchAndUpsertOrder(row.shopify_id).catch((err) => {
      console.error('[order-page] live refresh failed', err instanceof Error ? err.message : err)
      return null
    }), timeout])
    if (!fetched) return row
    return (await readOrder(row.legacy_resource_id)) ?? row
  } catch {
    return row
  }
}

/**
 * The customer's view of an order by Shopify's number for it (the id in the
 * order page's address), or null when there's no such order. With `live`, an
 * order that's still on its way is first refreshed from Shopify when the copy
 * is more than ten minutes old (at most a few seconds' wait).
 */
export async function loadCustomerOrder(legacyId: string, opts: { live?: boolean } = {}): Promise<CustomerOrderView | null> {
  if (!/^\d{1,20}$/.test(legacyId)) return null
  let row = await readOrder(legacyId)
  if (!row) return null
  if (opts.live && wantsLiveRefresh(row, Date.now())) row = await refreshed(row)

  const { data: lines, error } = await createAdminClient()
    .from('shopify_order_line_items')
    .select('title, variant_title, quantity, current_quantity, unfulfilled_quantity, discounted_total')
    .eq('order_shopify_id', row.shopify_id)
    .order('id')
  if (error) throw new Error(`shopify_order_line_items: ${error.message}`)

  const items: CustomerOrderItem[] = ((lines ?? []) as { title: string | null; variant_title: string | null; quantity: number | null; current_quantity: number | null; unfulfilled_quantity: number | null; discounted_total: number | string | null }[])
    .map((li) => ({
      title: li.title || 'Item',
      variant: li.variant_title && li.variant_title !== 'Default Title' ? li.variant_title : null,
      quantity: Number(li.current_quantity ?? li.quantity ?? 0),
      total: num(li.discounted_total),
      unshipped: Math.max(0, Number(li.unfulfilled_quantity ?? 0)),
    }))
    .filter((li) => li.quantity > 0)

  const cancelled = Boolean(row.cancelled_at)
  // Shopify's subtotal is after discounts. Shown as the items at their prices, then the discounts.
  const itemsSum = items.reduce((n, li) => n + (li.total ?? 0), 0)
  const subtotal = num(row.subtotal_price)
  const discounts = num(row.total_discounts)
  const off = discounts != null && discounts > 0.004 ? discounts : null
  const addsUp = off != null && subtotal != null && Math.abs(itemsSum - (subtotal + off)) < 0.02
  const shipments = boxesOf(shipmentsFromFulfillments(row.fulfillments))
  const unshipped = items.reduce((n, li) => n + li.unshipped, 0)
  const a = row.shipping_address
  const place = a ? [a.city, a.provinceCode || a.province].filter(Boolean).join(', ') || null : null
  const outstanding = num(row.total_outstanding)

  return {
    shopifyId: row.shopify_id,
    legacyId: row.legacy_resource_id,
    name: row.name,
    placedAt: row.processed_at ?? row.shopify_created_at,
    cancelled,
    payment: { status: row.financial_status, label: paymentLabel(row.financial_status), balanceDue: outstanding && outstanding > 0 ? outstanding : null },
    currency: row.currency ?? 'USD',
    totals: {
      subtotal: addsUp ? itemsSum : subtotal,
      discounts: addsUp ? off : null,
      discountsIncluded: addsUp ? null : off,
      shipping: num(row.total_shipping),
      tax: num(row.total_tax),
      total: cancelled ? num(row.total_price) : (num(row.current_total_price) ?? num(row.total_price)),
      refunded: num(row.total_refunded),
    },
    items,
    shipments,
    summary: deliverySummary({ fulfillmentStatus: row.fulfillment_status, cancelled, unshipped, placedAt: row.processed_at ?? row.shopify_created_at }, shipments),
    shipTo: a ? { name: a.name || a.firstName || null, place } : null,
    syncedAt: row.synced_at,
  }
}

// ─── The order page for an order not copied yet ───

/** What the order page (/order-status/<id>/) shows for a link whose signature checked out. */
export type OrderPageResult =
  | { kind: 'order'; order: CustomerOrderView }
  /** A real order that isn't in our copy yet: "still setting up", with Shopify's page when it's known. */
  | { kind: 'pending'; shopifyStatusUrl: string | null }
  /** No such order (Shopify says so, or it was deleted): the page's "this link doesn't work". */
  | { kind: 'missing' }

/** How long the page waits for Shopify, in all, for an order not copied yet. */
const NEW_ORDER_WAIT_MS = 5_000
/** Below this, there's no time left to ask Shopify for its order status page as well. */
const STATUS_PAGE_MIN_MS = 500
/**
 * How often the page may ask Shopify for one order that isn't copied yet: the signed link already
 * says which order it is, so this only keeps reloads (or a link passed around) from hammering
 * Shopify while it's down. Each try is one fetch, and its order status page when the fetch fails.
 */
const NEW_ORDER_FETCHES: RateRule = { max: 10, windowSeconds: 600 }

/** True when the copy has this order, deleted (a live one is read by readOrder). */
async function deletedInCopy(legacyId: string): Promise<boolean> {
  const { data, error } = await createAdminClient().from('shopify_orders').select('shopify_id').eq('legacy_resource_id', legacyId).not('deleted_at', 'is', null).limit(1)
  if (error) throw new Error(`shopify_orders: ${error.message}`)
  return Boolean(data?.length)
}

/** `work`, or `fallback` when it takes longer than `ms`. `work` must not reject. */
async function within<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), Math.max(0, ms))
  })
  try {
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The order page for a signed link (the caller checks the signature first). An order in our copy is
 * shown as always (loadCustomerOrder, live). One that isn't copied yet, such as a brand-new order
 * whose quote order confirmation went out before the webhook copied it, is copied from Shopify
 * on the spot with fetchAndUpsertOrder: the same one-off fetch staff make when they open an order
 * that isn't copied yet (src/lib/portal/admin/details.ts), written through upsert_shopify_orders
 * like every other path (.claude/skills/verify-shopify-copy-model). Only where the site is
 * deployed (a local run reads the production database, and a page view there shouldn't write to
 * it), at most NEW_ORDER_FETCHES per order, waiting at most NEW_ORDER_WAIT_MS.
 *
 * When that can't be done, the page says it's still being set up ("pending"), with Shopify's order
 * status page when Shopify gives it. An order Shopify says doesn't exist, or one deleted in our
 * copy, is "missing".
 */
export async function loadOrderPage(legacyId: string): Promise<OrderPageResult> {
  if (!/^\d{1,20}$/.test(legacyId)) return { kind: 'missing' }
  const shown = await loadCustomerOrder(legacyId, { live: true })
  if (shown) return { kind: 'order', order: shown }
  if (await deletedInCopy(legacyId)) return { kind: 'missing' }

  if (!process.env.VERCEL) return { kind: 'pending', shopifyStatusUrl: null }
  if (await overLimit('order-page-new-order', `order:${legacyId}`, NEW_ORDER_FETCHES)) return { kind: 'pending', shopifyStatusUrl: null }

  const gid = `gid://shopify/Order/${legacyId}`
  const deadline = Date.now() + NEW_ORDER_WAIT_MS
  const copied = await within<'copied' | 'gone' | 'failed' | 'late'>(
    fetchAndUpsertOrder(gid).then(
      (node) => (node ? 'copied' : 'gone'),
      (err) => {
        console.error('[order-page] copying a new order failed', legacyId, err instanceof Error ? err.message : err)
        return 'failed'
      },
    ),
    NEW_ORDER_WAIT_MS,
    'late',
  )
  if (copied === 'gone') return { kind: 'missing' }
  if (copied === 'copied') {
    const order = await loadCustomerOrder(legacyId)
    if (order) return { kind: 'order', order }
  }
  // Not shown after all: Shopify's own page, if it answers in the time left.
  const left = deadline - Date.now()
  const shopifyStatusUrl = left >= STATUS_PAGE_MIN_MS ? await within(shopifyStatusPageUrl(gid), left, null) : null
  return { kind: 'pending', shopifyStatusUrl }
}

/** "Tue, Dec 8", with the year when it isn't this year in Eastern time ("Mon, Apr 6, 2020": the copy goes back to 2019). */
const day = (value: string | null) => {
  if (!value) return null
  const d = new Date(value)
  const year = (x: Date) => x.toLocaleDateString('en-US', { year: 'numeric', timeZone: 'America/New_York' })
  const sameYear = year(d) === year(new Date())
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }), timeZone: 'America/New_York' })
}

/** One box in the order's short status (orderStatusForAssistant). */
export interface OrderStatusBox {
  box: number
  status: string
  carrier: string | null
  tracking: { number: string; link: string | null }[]
  /** Why there's no live tracking: no number on file, or no update for a month. */
  tracking_note?: string
  shipped: string | null
  expected: string | null
  delivered: string | null
  latest_scan: string | null
  items: string[]
}

/** The order in short (orderStatusForAssistant): what Crazy Curtis answers from, and what his "Track my order" card shows. */
export interface OrderStatusSummary {
  order: string
  placed: string | null
  status: string
  status_detail: string
  payment: string
  boxes: number
  boxes_delivered: number
  more_to_ship: boolean
  expected_by: string | null
  shipments: OrderStatusBox[]
  still_to_ship: string[]
  /** On an old order (nothing more is coming): items Shopify never marked shipped. Not "still to ship". */
  not_marked_shipped?: string[]
  order_page: string | null
  separate_boxes_notice?: string
}

/**
 * The order in short, for the website assistant to answer from and for the
 * order card in the site chat: status, each box with its tracking link, and
 * the order page link. No prices, addresses, emails or phone numbers.
 */
export function orderStatusForAssistant(view: CustomerOrderView): OrderStatusSummary {
  const summary = view.summary
  // An old order ('shipped': long since shipped or settled): what never shipped isn't on its way.
  const settled = summary.state === 'shipped'
  const unshipped = view.items.filter((i) => i.unshipped > 0).map((i) => `${i.unshipped} × ${i.title}${i.variant ? ` (${i.variant})` : ''}`)
  return {
    order: view.name,
    placed: day(view.placedAt),
    status: summary.label,
    status_detail: summary.detail,
    payment: view.payment.label,
    boxes: summary.boxes,
    boxes_delivered: summary.delivered,
    more_to_ship: summary.moreToShip && !settled,
    expected_by: day(lastExpectedDelivery(view.shipments)),
    shipments: view.shipments.map((s, i) => ({
      box: i + 1,
      status: s.label,
      carrier: s.carrier,
      tracking: s.packages.map((p) => ({ number: p.number, link: p.url })),
      ...(!s.packages.length
        ? { tracking_note: 'No tracking number on file for this box.' }
        : s.stale
          ? { tracking_note: `No tracking update since ${day(s.stale.lastUpdateAt) ?? 'long ago'}; where it is now isn't known.` }
          : {}),
      shipped: day(s.shippedAt),
      expected: day(s.estimatedDeliveryAt),
      delivered: day(s.deliveredAt),
      // A box gone quiet: its last scan is long out of date, so it isn't given as where the box is.
      latest_scan: s.events[0] && !s.stale ? [s.events[0].message ?? s.events[0].label, s.events[0].location].filter(Boolean).join(' · ') : null,
      items: s.items.map((i) => `${i.quantity} × ${i.title}${i.variant ? ` (${i.variant})` : ''}`),
    })),
    still_to_ship: settled ? [] : unshipped,
    ...(settled && unshipped.length ? { not_marked_shipped: unshipped } : {}),
    order_page: orderPageUrl(view.legacyId),
    // As on the order page: not for an order cancelled, or shipped long ago with nothing left to arrive.
    ...(summary.multipleBoxes && separateBoxesNoticeApplies(summary.state) ? { separate_boxes_notice: separateBoxesNoticeText() } : {}),
  }
}
