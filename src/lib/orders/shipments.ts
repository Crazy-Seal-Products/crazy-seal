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
  // Shopify's word for a fulfillment the carrier confirmed; it can come after FULFILLED, so it is
  // "Shipped" too (as "Label created" it would look like the box went backwards).
  CONFIRMED: 'shipped',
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
  /** Shopify's fulfillment id (gid://shopify/Fulfillment/…); for a box made of several, the first one's. */
  id: string
  /** Every Shopify fulfillment this box is: more than one when Shopify split one box (boxesOf). */
  fulfillmentIds: string[]
  /** Shopify's name for it, e.g. "#7173-F2" (joined for a box made of several). */
  name: string | null
  stage: ShipmentStage
  label: string
  carrier: string | null
  /** Tracking numbers (almost always one per shipment). */
  packages: ShipmentPackage[]
  /** When it was handed over (Shopify's createdAt for the fulfillment). */
  shippedAt: string | null
  inTransitAt: string | null
  /** Shopify's last change to the fulfillment (a scan or a status). */
  updatedAt: string | null
  deliveredAt: string | null
  estimatedDeliveryAt: string | null
  /** What's in this box, when Shopify says (orders synced before December 2026 don't). */
  items: ShipmentItem[]
  /** The carrier's scans, newest first. */
  events: ShipmentEvent[]
  /** Cancelled in Shopify: staff see it faded, customers don't see it. */
  cancelled: boolean
  /**
   * Set by boxesOf when a box that hasn't arrived has had no tracking update
   * for STALE_AFTER_DAYS: it's shown as plain "Shipped", with no expected
   * date, since whatever Shopify last said (a 2020 "Out for delivery") is no
   * longer news. `was` keeps that last word for staff.
   */
  stale?: { lastUpdateAt: string | null; was: string }
}

/** A box with no tracking update for this long is no longer "on its way": see Shipment.stale. */
export const STALE_AFTER_DAYS = 30
/** An order this old that Shopify never marked shipped has no shipping details to show. */
export const NO_DETAILS_AFTER_DAYS = 60
const DAY_MS = 86_400_000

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
    fulfillmentIds: [id],
    name: text(f.name, 40),
    stage,
    label: STAGE_LABEL[stage],
    carrier: packages[0]?.carrier ?? null,
    packages,
    shippedAt: iso(f.createdAt),
    inTransitAt: iso(f.inTransitAt),
    updatedAt: iso(f.updatedAt),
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

const byShipped = (a: Shipment, b: Shipment) => (a.shippedAt ?? '').localeCompare(b.shippedAt ?? '') || (a.name ?? '').localeCompare(b.name ?? '')

function mergeInto(group: Shipment[]): Shipment {
  if (group.length === 1) return group[0]
  const sorted = [...group].sort(byShipped)
  // The furthest along wins; at the same step, the one that needs attention.
  const lead = [...sorted].sort((a, b) => stepOf(b.stage) - stepOf(a.stage) || Number(needsAttention(b.stage)) - Number(needsAttention(a.stage)))[0]
  const packages = new Map<string, ShipmentPackage>()
  for (const s of sorted) for (const p of s.packages) if (!packages.has(p.number)) packages.set(p.number, p)
  const items = new Map<string, ShipmentItem>()
  for (const s of sorted) for (const it of s.items) {
    const key = `${it.title}\u0000${it.variant ?? ''}`
    const had = items.get(key)
    items.set(key, had ? { ...had, quantity: had.quantity + it.quantity } : { ...it })
  }
  const events = new Map<string, ShipmentEvent>()
  for (const s of sorted) for (const e of s.events) events.set(`${e.at}|${e.message}|${e.location}`, e)
  const latest = (values: (string | null)[]) => values.filter((v): v is string => Boolean(v)).sort().at(-1) ?? null
  const done = isDone(lead.stage)
  return {
    ...sorted[0],
    fulfillmentIds: sorted.flatMap((s) => s.fulfillmentIds),
    name: sorted.map((s) => s.name).filter(Boolean).join(', ') || null,
    stage: lead.stage,
    label: lead.label,
    carrier: sorted.find((s) => s.carrier)?.carrier ?? null,
    packages: [...packages.values()],
    updatedAt: latest(sorted.map((s) => s.updatedAt)),
    deliveredAt: done ? latest(sorted.map((s) => s.deliveredAt)) : null,
    estimatedDeliveryAt: done ? null : latest(sorted.map((s) => s.estimatedDeliveryAt)),
    items: [...items.values()],
    events: [...events.values()].sort((a, b) => (b.at ?? '').localeCompare(a.at ?? '')),
  }
}

/** When the box last had news: its latest scan, Shopify's last change, or when it shipped. */
function lastActivity(s: Shipment): string | null {
  return [s.events[0]?.at ?? null, s.updatedAt, s.inTransitAt, s.shippedAt].filter((v): v is string => Boolean(v)).sort().at(-1) ?? null
}

/**
 * A box not delivered and not heard of for STALE_AFTER_DAYS reads as plain
 * "Shipped" (see Shipment.stale). One that only ever had a label made keeps
 * "Label created": nobody saw it ship, so it isn't called shipped.
 */
function settle(box: Shipment, now: number): Shipment {
  if (isDone(box.stage) || box.cancelled || box.stale) return box
  const last = lastActivity(box)
  const at = Date.parse(last ?? '')
  if (Number.isFinite(at) && now - at <= STALE_AFTER_DAYS * DAY_MS) return box
  const stale = { lastUpdateAt: last, was: box.label }
  if (box.stage === 'preparing') return { ...box, estimatedDeliveryAt: null, stale }
  return { ...box, stage: 'shipped', label: STAGE_LABEL.shipped, estimatedDeliveryAt: null, stale }
}

/**
 * The boxes a customer (and staff) should see: shipments that aren't
 * cancelled, with fulfillments that share a tracking number merged into one
 * box (Shopify sometimes splits one box into two fulfillments), oldest first.
 * A box that hasn't arrived and has had no tracking news for a month is
 * shown as plain "Shipped" (old orders: Shopify's last word from years ago,
 * like "Out for delivery", isn't true any more).
 */
export function boxesOf(shipments: Shipment[], now = Date.now()): Shipment[] {
  const live = liveShipments(shipments)
  // Group by shared tracking number: a box joins the group of any number it shares.
  const groupOf = new Map<string, number>()
  const groups: Shipment[][] = []
  for (const s of live) {
    const found = [...new Set(s.packages.map((p) => groupOf.get(p.number)).filter((g): g is number => g !== undefined))]
    let target: number
    if (!found.length) {
      target = groups.push([]) - 1
    } else {
      target = found[0]
      for (const other of found.slice(1)) {
        groups[target].push(...groups[other])
        for (const moved of groups[other]) for (const p of moved.packages) groupOf.set(p.number, target)
        groups[other] = []
      }
    }
    groups[target].push(s)
    for (const p of s.packages) groupOf.set(p.number, target)
  }
  return groups
    .filter((g) => g.length)
    .map(mergeInto)
    .map((b) => settle(b, now))
    .sort(byShipped)
}

/**
 * How many boxes: one per box boxesOf() lists (a shipment Shopify gave two
 * tracking numbers is one card with both, and counted once, so the count
 * always matches what's listed).
 */
export function boxCount(shipments: Shipment[]): number {
  return boxesOf(shipments).length
}

export type OrderDelivery = 'cancelled' | 'preparing' | 'no_details' | 'label_created' | 'partly_shipped' | 'on_its_way' | 'shipped' | 'partly_delivered' | 'delivered'

export interface DeliverySummary {
  state: OrderDelivery
  /** Short, for a badge: "On its way". */
  label: string
  /** One plain sentence for the customer. */
  detail: string
  /** Boxes shipped so far (boxCount: what the lists show). */
  boxes: number
  /** Of those, delivered (counted the same way). */
  delivered: number
  /** True when more than one box is involved, so the "separate boxes" notice matters most. */
  multipleBoxes: boolean
  /** Some items haven't shipped yet. */
  moreToShip: boolean
}

/**
 * Where the whole order is. `fulfillmentStatus` is Shopify's for the order
 * (FULFILLED, PARTIALLY_FULFILLED, UNFULFILLED…); `unshipped` is the number
 * of units not shipped yet, when known; `placedAt` tells an old order (the
 * copy goes back to 2019, much of it without tracking) from a new one.
 */
export function deliverySummary(
  order: { fulfillmentStatus: string | null; cancelled: boolean; unshipped?: number | null; placedAt?: string | null },
  shipments: Shipment[],
  now = Date.now(),
): DeliverySummary {
  const live = boxesOf(shipments, now)
  const boxes = live.length
  const delivered = live.filter((b) => isDone(b.stage)).length
  const status = (order.fulfillmentStatus ?? '').toUpperCase()
  const moreToShip = live.length > 0 && (status === 'PARTIALLY_FULFILLED' || (status !== 'FULFILLED' && Number(order.unshipped ?? 0) > 0))
  const base = { boxes, delivered, multipleBoxes: boxes > 1 || moreToShip, moreToShip }
  if (order.cancelled) return { ...base, state: 'cancelled', label: 'Cancelled', detail: 'This order was cancelled.', moreToShip: false }
  if (!live.length) {
    // Shopify says it shipped, but there's no shipment on file (older orders were sometimes marked by hand).
    if (status === 'FULFILLED') {
      return { ...base, state: 'shipped', label: 'Shipped', detail: 'This order shipped, but its tracking numbers aren’t on file here. Call us if you need help with it.' }
    }
    if (status === 'PARTIALLY_FULFILLED') {
      return { ...base, state: 'shipped', label: 'Partly shipped', detail: 'Part of this order shipped, but its tracking numbers aren’t on file here. Call us if you need help with it.' }
    }
    if (placedLongAgo(order.placedAt, now)) {
      return { ...base, state: 'no_details', label: 'Ordered', detail: 'We don’t have shipping details for this order here. Call us if you need help with it.' }
    }
    return { ...base, state: 'preparing', label: 'Getting ready to ship', detail: 'We’re getting your order ready. Tracking numbers show here as soon as it ships.' }
  }
  if (live.every((b) => b.stage === 'preparing') && live.every((b) => b.stale)) {
    // Labels made long ago that the carrier never scanned: an old order, not one about to ship.
    return {
      ...base,
      state: 'shipped',
      label: 'Label created',
      detail: 'A shipping label was made for this order a while ago, but the carrier never scanned it. If something never arrived, call us.',
    }
  }
  if (live.every((b) => b.stage === 'preparing')) {
    const carrier = live.find((b) => b.carrier)?.carrier ?? 'the carrier'
    const what = moreToShip ? 'Part of your order is' : boxes > 1 ? 'Your boxes are' : 'Your order is'
    return {
      ...base,
      state: 'label_created',
      label: 'Label created',
      detail: `${what} packed and labeled. ${boxes > 1 ? 'Their' : 'Its'} tracking starts moving once ${carrier} picks ${boxes > 1 ? 'them' : 'it'} up.${moreToShip ? ' The rest ships separately.' : ''}`,
    }
  }
  if (delivered === boxes && !moreToShip) {
    return { ...base, state: 'delivered', label: 'Delivered', detail: boxes > 1 ? 'Every box has been delivered.' : 'Your order has been delivered.' }
  }
  if (delivered === boxes && placedLongAgo(order.placedAt, now)) {
    // An old order: what never shipped isn't still coming.
    return {
      ...base,
      state: 'shipped',
      label: 'Partly delivered',
      detail: 'Everything that shipped has arrived. Some items aren’t marked shipped. If you’re missing anything, call us.',
    }
  }
  if (delivered === boxes) {
    return {
      ...base,
      state: 'partly_delivered',
      label: 'Partly delivered',
      detail: 'Everything that has shipped so far has arrived. The rest of your order ships separately, with its own tracking number.',
    }
  }
  // Every box not yet delivered has had no tracking news for a month: an old order, not one on its way.
  const waiting = live.filter((b) => !isDone(b.stage))
  if (waiting.every((b) => b.stale)) {
    // Boxes with no tracking number at all are "not on file", not "not updated".
    const untracked = waiting.every((b) => !b.packages.length)
    // Items Shopify never marked shipped are said too, so the summary agrees with "Still to ship".
    const rest = moreToShip ? ' Some items aren’t marked shipped.' : ''
    return {
      ...base,
      state: 'shipped',
      label: delivered ? 'Partly delivered' : moreToShip ? 'Partly shipped' : 'Shipped',
      detail: delivered
        ? `Some boxes show as delivered. ${untracked ? 'The others have no tracking number on file' : 'The others haven’t had a tracking update in a long time'}.${rest} If something never arrived, call us.`
        : untracked
          ? `${moreToShip ? 'Part of this order' : 'This order'} shipped a while ago. Its tracking numbers aren’t on file here.${rest} If something never arrived, call us.`
          : `${moreToShip ? 'Part of this order' : 'This order'} shipped a while ago, and its tracking hasn’t updated in a long time.${rest} If something never arrived, call us.`,
    }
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
  return { ...base, state: 'on_its_way', label: 'On its way', detail: boxes > 1 ? 'Every box has shipped.' : 'Your order has shipped.' }
}

/**
 * Whether the bold "may arrive in more than one box, on different days" notice
 * belongs with this order: not once it's cancelled, and not on an old order
 * that shipped long ago or has no shipping details (there's nothing left to
 * arrive). The order page, the assistant and Curtis's order card all use it.
 */
export function separateBoxesNoticeApplies(state: OrderDelivery): boolean {
  return state !== 'cancelled' && state !== 'shipped' && state !== 'no_details' && state !== 'delivered'
}

/** Placed more than NO_DETAILS_AFTER_DAYS ago: anything not shipped by now isn't on its way. */
function placedLongAgo(placedAt: string | null | undefined, now: number): boolean {
  const placed = Date.parse(placedAt ?? '')
  return Number.isFinite(placed) && now - placed > NO_DETAILS_AFTER_DAYS * DAY_MS
}

/** The latest expected delivery among the boxes still on the way, or null (never for a box gone quiet). */
export function lastExpectedDelivery(shipments: Shipment[], now = Date.now()): string | null {
  return boxesOf(shipments, now)
    .filter((s) => !isDone(s.stage) && s.estimatedDeliveryAt)
    .map((s) => s.estimatedDeliveryAt as string)
    .sort()
    .at(-1) ?? null
}
