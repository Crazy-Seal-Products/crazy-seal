import { carrierName, trackingLink } from './carriers'

/**
 * Shipments: what the admin, the portal, the customer's order page, the "on
 * its way" email and the website assistant show about where an order is.
 *
 * They come from the order's Shopify fulfillments, which the sync keeps in
 * shopify_orders.fulfillments (src/lib/shopify/commerce-queries.ts). Thermo
 * makes one fulfillment per box, each with its own FedEx tracking number, a
 * few seconds apart, and FedEx often delivers the boxes on different days.
 * Sometimes two fulfillments share one tracking number (one box, split in
 * Shopify), so boxes are counted by distinct tracking number.
 *
 * Everything here is plain data in, plain data out: the rows come from the
 * database as JSON, so every field is checked rather than trusted.
 */

export type ShipmentStage =
  | 'preparing'
  | 'shipped'
  | 'in_transit'
  | 'delayed'
  | 'out_for_delivery'
  | 'attempted'
  | 'problem'
  | 'ready_for_pickup'
  | 'delivered'
  | 'picked_up'
  | 'cancelled'

export const STAGE_LABEL: Record<ShipmentStage, string> = {
  preparing: 'Label created',
  shipped: 'Shipped',
  in_transit: 'In transit',
  delayed: 'Running late',
  out_for_delivery: 'Out for delivery',
  attempted: 'Delivery attempted',
  problem: 'Delivery problem',
  ready_for_pickup: 'Ready for pickup',
  delivered: 'Delivered',
  picked_up: 'Picked up',
  cancelled: 'Cancelled',
}

/** Shopify's fulfillment display statuses and event statuses, as our stages. */
const FROM_SHOPIFY: Record<string, ShipmentStage> = {
  ATTEMPTED_DELIVERY: 'attempted',
  CANCELED: 'cancelled',
  CANCELLED: 'cancelled',
  LABEL_VOIDED: 'cancelled',
  CONFIRMED: 'preparing',
  LABEL_PRINTED: 'preparing',
  LABEL_PURCHASED: 'preparing',
  SUBMITTED: 'preparing',
  DELIVERED: 'delivered',
  FAILURE: 'problem',
  NOT_DELIVERED: 'problem',
  DELAYED: 'delayed',
  FULFILLED: 'shipped',
  MARKED_AS_FULFILLED: 'shipped',
  IN_TRANSIT: 'in_transit',
  CARRIER_PICKED_UP: 'in_transit',
  OUT_FOR_DELIVERY: 'out_for_delivery',
  PICKED_UP: 'picked_up',
  READY_FOR_PICKUP: 'ready_for_pickup',
}

/** A stage from one of Shopify's status words, or null for one we don't know. */
export function stageFromShopify(status: unknown): ShipmentStage | null {
  return typeof status === 'string' ? (FROM_SHOPIFY[status.toUpperCase()] ?? null) : null
}

/** The four steps a box goes through, for the progress bars. */
export const SHIPMENT_STEPS = ['Shipped', 'In transit', 'Out for delivery', 'Delivered'] as const

/** Which of SHIPMENT_STEPS a stage has reached (0 to 3). */
export function stepOf(stage: ShipmentStage): number {
  switch (stage) {
    case 'delivered':
    case 'picked_up':
      return 3
    case 'out_for_delivery':
    case 'attempted':
    case 'ready_for_pickup':
      return 2
    case 'in_transit':
    case 'delayed':
    case 'problem':
      return 1
    default:
      return 0
  }
}

export function isDone(stage: ShipmentStage): boolean {
  return stage === 'delivered' || stage === 'picked_up'
}

/** A stage that needs a person's attention (shown in warning colours). */
export function needsAttention(stage: ShipmentStage): boolean {
  return stage === 'attempted' || stage === 'problem' || stage === 'delayed'
}

export interface ShipmentPackage {
  number: string
  carrier: string | null
  /** The carrier's tracking page (https), or null when there's none. */
  url: string | null
}

export interface ShipmentEvent {
  stage: ShipmentStage
  label: string
  at: string | null
  /** The carrier's own words, e.g. "Departed from FedEx Facility". */
  message: string | null
  /** "Bloomington, CA" */
  location: string | null
}

export interface ShipmentItem {
  title: string
  variant: string | null
  quantity: number
}

export interface Shipment {
  /** Shopify's fulfillment id (gid://shopify/Fulfillment/…). */
  id: string
  /** Shopify's name for it, e.g. "#7173-F2". */
  name: string | null
  stage: ShipmentStage
  label: string
  carrier: string | null
  /** Tracking numbers (almost always one per shipment). */
  packages: ShipmentPackage[]
  /** When it was handed over (Shopify's createdAt for the fulfillment). */
  shippedAt: string | null
  inTransitAt: string | null
  deliveredAt: string | null
  estimatedDeliveryAt: string | null
  /** What's in this box, when Shopify says (orders synced before December 2026 don't). */
  items: ShipmentItem[]
  /** The carrier's scans, newest first. */
  events: ShipmentEvent[]
  /** Cancelled in Shopify: staff see it faded, customers don't see it. */
  cancelled: boolean
}

const text = (v: unknown, max = 200): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
const iso = (v: unknown): string | null => {
  if (typeof v !== 'string' || !v) return null
  return Number.isFinite(Date.parse(v)) ? v : null
}
const record = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : Array.isArray(record(v)?.nodes) ? (record(v)!.nodes as unknown[]) : [])

function titleCase(value: string): string {
  // FedEx writes cities in capitals ("BLOOMINGTON"); Shopify sometimes doesn't.
  return value === value.toUpperCase() ? value.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()) : value
}

function place(e: Record<string, unknown>): string | null {
  const city = text(e.city, 60)
  const region = text(e.province, 40)
  const country = text(e.country, 40)
  const parts = [city ? titleCase(city) : null, region && region.length <= 3 ? region.toUpperCase() : region ? titleCase(region) : null]
  if (!city && !region && country) parts.push(country)
  const out = parts.filter(Boolean).join(', ')
  return out || null
}

function parseShipment(raw: unknown): Shipment | null {
  const f = record(raw)
  const id = text(f?.id, 120)
  if (!f || !id) return null
  const status = typeof f.status === 'string' ? f.status.toUpperCase() : ''
  const cancelled = ['CANCELLED', 'ERROR', 'FAILURE'].includes(status) || stageFromShopify(f.displayStatus) === 'cancelled'
  const events: ShipmentEvent[] = list(f.events)
    .map((raw) => {
      const e = record(raw)
      if (!e) return null
      const stage = stageFromShopify(e.status) ?? 'in_transit'
      return { stage, label: STAGE_LABEL[stage], at: iso(e.happenedAt), message: text(e.message, 160), location: place(e) }
    })
    .filter((e): e is ShipmentEvent => Boolean(e))
    .sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''))
  const deliveredAt = iso(f.deliveredAt)
  let stage: ShipmentStage = cancelled
    ? 'cancelled'
    : (stageFromShopify(f.displayStatus) ?? (status === 'OPEN' || status === 'PENDING' ? 'preparing' : (events[0]?.stage ?? 'shipped')))
  // Shopify's word can lag its own delivery time.
  if (!cancelled && deliveredAt && !isDone(stage)) stage = 'delivered'
  const seen = new Set<string>()
  const packages: ShipmentPackage[] = []
  for (const raw of list(f.trackingInfo)) {
    const t = record(raw)
    const number = text(t?.number, 80)
    if (!t || !number || seen.has(number)) continue
    seen.add(number)
    packages.push({ number, carrier: carrierName(text(t.company, 80)), url: trackingLink({ company: text(t.company, 80), number, url: text(t.url, 1000) }) })
  }
  const items: ShipmentItem[] = list(f.fulfillmentLineItems)
    .map((raw) => {
      const n = record(raw)
      const li = record(n?.lineItem)
      const title = text(li?.title, 120)
      const quantity = Number(n?.quantity)
      if (!title || !Number.isFinite(quantity) || quantity <= 0) return null
      const variant = text(li?.variantTitle, 80)
      return { title, variant: variant && variant !== 'Default Title' ? variant : null, quantity }
    })
    .filter((i): i is ShipmentItem => Boolean(i))
  return {
    id,
    name: text(f.name, 40),
    stage,
    label: STAGE_LABEL[stage],
    carrier: packages[0]?.carrier ?? null,
    packages,
    shippedAt: iso(f.createdAt),
    inTransitAt: iso(f.inTransitAt),
    deliveredAt,
    estimatedDeliveryAt: isDone(stage) ? null : iso(f.estimatedDeliveryAt),
    items,
    events,
    cancelled,
  }
}

/**
 * The order's shipments from its stored fulfillments, oldest first (the order
 * Thermo shipped them), cancelled ones last.
 */
export function shipmentsFromFulfillments(fulfillments: unknown): Shipment[] {
  return list(fulfillments)
    .map(parseShipment)
    .filter((s): s is Shipment => Boolean(s))
    .sort((a, b) => Number(a.cancelled) - Number(b.cancelled) || (a.shippedAt ?? '').localeCompare(b.shippedAt ?? '') || (a.name ?? '').localeCompare(b.name ?? ''))
}

/** The shipments a customer sees: not cancelled ones. */
export function liveShipments(shipments: Shipment[]): Shipment[] {
  return shipments.filter((s) => !s.cancelled)
}

/** How many boxes: distinct tracking numbers, plus shipments that have none. */
export function boxCount(shipments: Shipment[]): number {
  const numbers = new Set<string>()
  let untracked = 0
  for (const s of liveShipments(shipments)) {
    if (!s.packages.length) untracked++
    for (const p of s.packages) numbers.add(p.number)
  }
  return numbers.size + untracked
}

export type OrderDelivery = 'cancelled' | 'preparing' | 'partly_shipped' | 'on_its_way' | 'partly_delivered' | 'delivered'

export interface DeliverySummary {
  state: OrderDelivery
  /** Short, for a badge: "On its way". */
  label: string
  /** One plain sentence for the customer. */
  detail: string
  /** Boxes shipped so far (distinct tracking numbers). */
  boxes: number
  delivered: number
  /** True when more than one box is involved, so the "separate boxes" notice matters most. */
  multipleBoxes: boolean
  /** Some items haven't shipped yet. */
  moreToShip: boolean
}

/**
 * Where the whole order is. `fulfillmentStatus` is Shopify's for the order
 * (FULFILLED, PARTIALLY_FULFILLED, UNFULFILLED…); `unshipped` is the number
 * of units not shipped yet, when known.
 */
export function deliverySummary(order: { fulfillmentStatus: string | null; cancelled: boolean; unshipped?: number | null }, shipments: Shipment[]): DeliverySummary {
  const live = liveShipments(shipments)
  const boxes = boxCount(shipments)
  const delivered = live.filter((s) => isDone(s.stage)).length
  const status = (order.fulfillmentStatus ?? '').toUpperCase()
  const moreToShip = live.length > 0 && (status === 'PARTIALLY_FULFILLED' || (status !== 'FULFILLED' && Number(order.unshipped ?? 0) > 0))
  const base = { boxes, delivered, multipleBoxes: boxes > 1 || moreToShip, moreToShip }
  if (order.cancelled) return { ...base, state: 'cancelled', label: 'Cancelled', detail: 'This order was cancelled.', moreToShip: false }
  if (!live.length) {
    return { ...base, state: 'preparing', label: 'Getting ready to ship', detail: 'We’re getting your order ready. Tracking numbers show here as soon as it ships.' }
  }
  if (delivered === live.length && !moreToShip) {
    return { ...base, state: 'delivered', label: 'Delivered', detail: live.length > 1 ? 'Every box has been delivered.' : 'Your order has been delivered.' }
  }
  if (delivered > 0) {
    return {
      ...base,
      state: 'partly_delivered',
      label: 'Partly delivered',
      detail: moreToShip ? 'Some boxes have arrived. More are on the way, and the rest of your order ships separately.' : 'Some boxes have arrived, and the rest are on the way.',
    }
  }
  if (moreToShip) {
    return { ...base, state: 'partly_shipped', label: 'Partly shipped', detail: 'Part of your order has shipped. The rest ships separately, with its own tracking number.' }
  }
  return { ...base, state: 'on_its_way', label: 'On its way', detail: live.length > 1 ? 'Every box has shipped.' : 'Your order has shipped.' }
}

/** The latest expected delivery among the boxes still on the way, or null. */
export function lastExpectedDelivery(shipments: Shipment[]): string | null {
  return liveShipments(shipments)
    .filter((s) => !isDone(s.stage) && s.estimatedDeliveryAt)
    .map((s) => s.estimatedDeliveryAt as string)
    .sort()
    .at(-1) ?? null
}
