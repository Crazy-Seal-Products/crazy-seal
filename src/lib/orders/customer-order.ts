import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAndUpsertOrder } from '@/lib/shopify/sync'
import { orderPageUrl } from './links'
import { separateBoxesNoticeText } from './notice'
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
