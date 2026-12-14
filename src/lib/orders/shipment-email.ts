import type { EmailMessage } from '@/lib/email/gmail'
import { escapeHtml, firstNameHtml, isSingleEmailAddress } from '@/lib/email/html'
import { queue, toRow, type OutboxJob } from '@/lib/outbox'
import { SUPPORT_PHONE } from '@/lib/pro/config'
import type { ShopifyOrderNode } from '@/lib/shopify/commerce-map'
import { createAdminClient } from '@/lib/supabase/admin'
import { orderPageUrl } from './links'
import { separateBoxesNoticeHtml } from './notice'
import { boxesOf, deliverySummary, liveShipments, shipmentsFromFulfillments, type Shipment } from './shipments'

/**
 * "Your order is on its way": emailed to the customer when Thermo ships
 * boxes, with each box's tracking link, the order page link and the bold
 * separate-boxes notice.
 *
 * When: an order webhook (src/app/api/shopify/webhooks) or the regular
 * refresh from Shopify (src/lib/portal/admin/refresh.ts) sees shipments that
 * have tracking numbers and haven't been emailed about. Thermo makes one
 * shipment per box, a few seconds apart, so nothing goes until the newest one
 * is a minute old: the boxes of one burst go in one email. A box that ships
 * days later gets its own email.
 *
 * Once per box: migration 062's order_shipment_notices claims each box and
 * queues the email in one transaction, so webhooks, refreshes and retries
 * can't email about a box twice. Before 062 is applied, each box gets its own
 * email instead, kept to one by the outbox's dedupe key. The email goes
 * through the outbox (retried until it goes; "Send again" on the admin's
 * Deliveries page resends that same email). If the outbox can't be written,
 * nothing is sent rather than risk sending twice.
 *
 * Off until SHIPMENT_EMAILS_FROM is set to a date and time (ISO 8601, e.g.
 * 2026-12-14T09:00:00-05:00): only boxes shipped from then on, and in the
 * last three days, are emailed about, so switching it on never emails about
 * old orders. Shopify's own shipping confirmation email is separate: turn
 * that off in Shopify when this goes on, or customers get both.
 */

export const SHIPMENT_EMAIL_TOPIC = 'order.shipment_on_its_way'

/** Boxes shipped longer ago than this are never emailed about (a late webhook, a backfill). */
const WINDOW_MS = 3 * 86_400_000
/** How long the newest box must have been shipped before the email goes, so a burst of boxes is one email. */
export const SETTLE_MS = 60_000
/** The same for the refresh: under its one-minute overlap (src/lib/portal/admin/refresh.ts). */
export const REFRESH_SETTLE_MS = 45_000

/** The outbox key of the email that first told the customer about a box. */
export const shipmentEmailKey = (fulfillmentId: string) => `order.shipment:${fulfillmentId}`

/** When the emails start (SHIPMENT_EMAILS_FROM), or null when they're off. */
export function shipmentEmailsFrom(): number | null {
  const raw = process.env.SHIPMENT_EMAILS_FROM?.trim()
  if (!raw) return null
  const at = Date.parse(raw)
  return Number.isFinite(at) ? at : null
}

type ShipmentOrder = Pick<ShopifyOrderNode, 'id' | 'legacyResourceId' | 'name' | 'email' | 'test' | 'cancelledAt' | 'displayFulfillmentStatus' | 'shippingAddress' | 'billingAddress' | 'customer' | 'fulfillments' | 'lineItems'>

function recipient(order: ShipmentOrder): string | null {
  const address = (order.email || order.customer?.defaultEmailAddress?.emailAddress || '').trim().toLowerCase()
  return isSingleEmailAddress(address) ? address : null
}

export interface ShipmentEmailPlan {
  /** Boxes that could be in an email now (before checking which were already emailed about). */
  ready: Shipment[]
  /** How long to wait for more boxes of the same burst first (0: go now). */
  waitMs: number
}

/**
 * Which of the order's boxes the email could be about, or null when the
 * order gets no email (emails off, a test or cancelled order, no usable email
 * address, nothing shipped with tracking in the last three days).
 */
export function shipmentEmailPlan(order: ShipmentOrder, now = Date.now(), settleMs = SETTLE_MS): ShipmentEmailPlan | null {
  const from = shipmentEmailsFrom()
  if (from == null || order.test || order.cancelledAt || !recipient(order)) return null
  const ready = liveShipments(shipmentsFromFulfillments(order.fulfillments)).filter((s) => {
    const at = Date.parse(s.shippedAt ?? '')
    return s.packages.length > 0 && Number.isFinite(at) && at >= from && now - at <= WINDOW_MS
  })
  if (!ready.length) return null
  const newest = Math.max(...ready.map((s) => Date.parse(s.shippedAt!)))
  return { ready, waitMs: Math.max(0, settleMs - (now - newest)) }
}

// ─── The email ───

const TZ = 'America/New_York'
const longDay = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: TZ }) : null)

function boxHtml(s: Shipment, number: number): string {
  const tracking = s.packages
    .map((p) => {
      const label = `${p.carrier ?? 'Tracking'} ${p.number}`
      return p.url
        ? `<a href="${escapeHtml(p.url)}" target="_blank" rel="noopener noreferrer" style="color:#125F97;font-weight:bold;">${escapeHtml(label)}</a>`
        : `<strong>${escapeHtml(label)}</strong>`
    })
    .join('<br>')
  const expected = longDay(s.estimatedDeliveryAt)
  const items = s.items.length
    ? `<br><span style="color:#555;font-size:13px;">In this box: ${s.items.map((i) => escapeHtml(`${i.quantity} × ${i.title}${i.variant ? ` (${i.variant})` : ''}`)).join(', ')}</span>`
    : ''
  return `<tr><td style="padding:10px 12px;border-bottom:1px solid #eee;vertical-align:top;font-weight:bold;white-space:nowrap;width:56px;">Box ${number}</td><td style="padding:10px 12px;border-bottom:1px solid #eee;">${tracking}${expected ? `<br><span style="color:#333;">Expected ${escapeHtml(expected)}</span>` : ''}${items}</td></tr>`
}

/**
 * The email about `shipments` (the fulfillments not emailed about yet) for an
 * order. Exported for the email snapshot tests. Fulfillments that share a
 * tracking number are one box (boxesOf), so they're one line.
 */
export function shipmentEmail(order: ShipmentOrder, shipments: Shipment[]): EmailMessage {
  const to = recipient(order)
  if (!to) throw new Error('shipment email: the order has no usable email address')
  const all = boxesOf(shipmentsFromFulfillments(order.fulfillments))
  const unshipped = (order.lineItems?.nodes ?? []).reduce((n, li) => n + Math.max(0, Number(li.unfulfilledQuantity ?? 0)), 0)
  const summary = deliverySummary({ fulfillmentStatus: order.displayFulfillmentStatus ?? null, cancelled: false, unshipped }, all)
  const freshIds = new Set(shipments.flatMap((s) => s.fulfillmentIds))
  const boxes = all.filter((b) => b.fulfillmentIds.some((id) => freshIds.has(id)))
  if (!boxes.length) throw new Error('shipment email: none of those shipments is a box of this order')
  const fresh = new Set(boxes.map((b) => b.id))
  const firstFresh = Math.min(...boxes.map((b) => Date.parse(b.shippedAt ?? '') || Infinity))
  const earlier = all.some((s) => !fresh.has(s.id) && (Date.parse(s.shippedAt ?? '') || 0) < firstFresh)
  const name = order.name
  const labelOnly = boxes.every((b) => b.stage === 'preparing')
  const carrier = boxes.find((b) => b.carrier)?.carrier ?? 'the carrier'
  const subject = labelOnly
    ? `${earlier ? 'More of your' : summary.moreToShip ? 'Part of your' : 'Your'} Crazy Seal order ${name} is packed and ready to ship`
    : earlier
      ? `More of your Crazy Seal order ${name} is on its way`
      : summary.moreToShip
        ? `Part of your Crazy Seal order ${name} is on its way`
        : `Your Crazy Seal order ${name} is on its way`
  const first = firstNameHtml(order.shippingAddress?.firstName || order.billingAddress?.firstName || order.customer?.displayName || '') || 'there'
  const count = boxes.length === 1 ? 'a box' : `${boxes.length} boxes`
  const rows = boxes.map((b) => boxHtml(b, all.findIndex((s) => s.id === b.id) + 1)).join('')
  const pageUrl = orderPageUrl(order.id)
  const button = pageUrl
    ? `<p style="margin:24px 0 8px;"><a href="${escapeHtml(pageUrl)}" target="_blank" style="display:inline-block;background:#5BA411;color:#ffffff;font-weight:bold;padding:12px 24px;border-radius:8px;text-decoration:none;">See Your Order</a></p>
  <p style="margin:0 0 16px;font-size:13px;color:#555;">Your order page shows every box and its tracking, and updates as they move. Bookmark it.</p>`
    : ''
  const rest = summary.moreToShip ? `<p>The rest of your order ships separately. We’ll email you its tracking when it does.</p>` : ''
  return {
    to,
    subject,
    html: `
      <div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;color:#333;max-width:600px;">
        <p>Hi ${first},</p>
        <p>${
          labelOnly
            ? `Good news: ${count} from your Crazy Seal order <strong>${escapeHtml(name)}</strong> ${boxes.length === 1 ? 'is' : 'are'} packed and labeled. The tracking starts moving once ${escapeHtml(carrier)} picks ${boxes.length === 1 ? 'it' : 'them'} up.`
            : `Good news: ${count} from your Crazy Seal order <strong>${escapeHtml(name)}</strong> ${boxes.length === 1 ? 'has' : 'have'} shipped.`
        }</p>
        ${separateBoxesNoticeHtml()}
        <table style="border-collapse:collapse;width:100%;max-width:600px;font-size:14px;margin:8px 0;">${rows}</table>
        ${rest}
        ${button}
        <p>Questions about your order? Call us at <strong>${escapeHtml(SUPPORT_PHONE)}</strong> (M-F 9AM-6PM EST) or reply to this email.</p>
        <p>— The Crazy Seal Team</p>
      </div>
    `,
  }
}

function emailJob(order: ShipmentOrder, boxes: Shipment[]): OutboxJob {
  return { kind: 'email', topic: SHIPMENT_EMAIL_TOPIC, dedupeKey: shipmentEmailKey(boxes[0].id), payload: shipmentEmail(order, boxes), maxAttempts: 8 }
}

// ─── Queueing it once ───

const missing = (error: { code?: string } | null | undefined) => ['PGRST202', 'PGRST205', '42883', '42P01'].includes(error?.code ?? '')

let warnedNoTable = false
function warnNoTable() {
  if (warnedNoTable) return
  warnedNoTable = true
  console.error('[shipment-email] migration 062 (order_shipment_notices) not applied: one email per box instead of one per burst')
}

/** The order's boxes already in an email (or claimed for one), and whether migration 062 is there. */
async function covered(orderId: string, ids: string[]): Promise<{ ids: Set<string>; claims: boolean }> {
  const db = createAdminClient()
  const [notices, keyed] = await Promise.all([
    db.from('order_shipment_notices').select('fulfillment_id').eq('order_shopify_id', orderId),
    db.from('outbox').select('dedupe_key').in('dedupe_key', ids.map(shipmentEmailKey)),
  ])
  if (keyed.error) throw new Error(`outbox: ${keyed.error.message}`)
  if (notices.error && !missing(notices.error)) throw new Error(`order_shipment_notices: ${notices.error.message}`)
  const out = new Set<string>(((notices.data ?? []) as { fulfillment_id: string }[]).map((r) => r.fulfillment_id))
  for (const r of (keyed.data ?? []) as { dedupe_key: string }[]) out.add(r.dedupe_key.slice('order.shipment:'.length))
  return { ids: out, claims: !notices.error }
}

/**
 * Before migration 062: one email per box (a box Shopify split into two
 * fulfillments is one email), each kept to one by its dedupe key, the first
 * fulfillment's. The others are then left out as already told (same tracking
 * number). Apply 062 before switching the emails on, so a burst of boxes is
 * one email.
 */
async function queuePerBox(order: ShipmentOrder, fresh: Shipment[]): Promise<string[]> {
  warnNoTable()
  const queued = await queue(boxesOf(fresh).map((b) => emailJob(order, [b])))
  if (!queued.queued) {
    console.error(`[shipment-email] the outbox can't be written; not emailing about ${order.name} rather than risk sending twice`)
    return []
  }
  return queued.ids
}

/**
 * Queues the "on its way" email for the order's boxes that haven't been
 * emailed about, and returns the outbox ids queued (deliver them with
 * deliverDue). Nothing when the plan says there's nothing to send, or to
 * wait for more boxes. Throws when the database can't be read.
 */
export async function queueShipmentEmails(order: ShipmentOrder, opts: { now?: number; settleMs?: number } = {}): Promise<string[]> {
  const plan = shipmentEmailPlan(order, opts.now ?? Date.now(), opts.settleMs ?? SETTLE_MS)
  if (!plan || plan.waitMs > 0) return []
  const all = shipmentsFromFulfillments(order.fulfillments)
  for (let attempt = 0; attempt < 3; attempt++) {
    // Every fulfillment, cancelled ones too: one emailed about and then voided still counts as told.
    const done = await covered(order.id, all.map((s) => s.id))
    // Tracking numbers the customer already has: a fulfillment Shopify split off a box already
    // emailed about adds nothing new, so it's left out (and never emailed about on its own).
    // Cancelled ones count too: a box voided and made again with the same number is already told.
    const told = new Set(all.filter((s) => done.ids.has(s.id)).flatMap((s) => s.packages.map((p) => p.number)))
    const fresh = plan.ready.filter((s) => !done.ids.has(s.id) && !s.packages.every((p) => told.has(p.number)))
    if (!fresh.length) return []
    if (!done.claims) return queuePerBox(order, fresh)
    // Claimed with them: the order's other fulfillments with the same tracking numbers (a box voided
    // and made again, or split), cancelled ones too. Someone holding an older or newer copy of the
    // order then always asks to claim one of the same rows, so the lock answers "taken" and one
    // email goes, however the two copies differ (docs/statecharts/shipment-emails).
    const freshIds = new Set(fresh.map((s) => s.id))
    const numbers = new Set(fresh.flatMap((s) => s.packages.map((p) => p.number)))
    const twins = all.filter((s) => !done.ids.has(s.id) && !freshIds.has(s.id) && s.packages.some((p) => numbers.has(p.number)))
    const { data, error } = await createAdminClient().rpc('order_shipment_notice', {
      p_order: order.id,
      p_fulfillments: [...freshIds, ...twins.map((s) => s.id)],
      p_job: toRow(emailJob(order, fresh)),
    })
    if (error && missing(error)) return queuePerBox(order, fresh)
    if (error) throw new Error(`order_shipment_notice: ${error.message}`)
    const answer = data as { status?: string; outbox_id?: string } | null
    if (answer?.status === 'queued' && answer.outbox_id) return [answer.outbox_id]
    // Another webhook or refresh claimed some of these boxes first: look again, without them.
    if (answer?.status === 'taken') continue
    return []
  }
  return []
}

/**
 * queueShipmentEmails for the refresh and the webhook: logs instead of
 * throwing. `settleMs` is shorter for the refresh (REFRESH_SETTLE_MS): it
 * starts each run a minute before the last one asked Shopify, so an order it
 * skipped because a box was only seconds old is read again next time.
 */
export async function queueShipmentEmailsQuietly(order: ShipmentOrder, opts: { settleMs?: number } = {}): Promise<string[]> {
  try {
    return await queueShipmentEmails(order, opts)
  } catch (err) {
    console.error(`[shipment-email] ${order.name}:`, err instanceof Error ? err.message : err)
    return []
  }
}

// ─── For the admin ───

export interface ShipmentEmailNote {
  label: string
  tone: 'good' | 'warn' | 'bad' | 'neutral' | 'gold'
}

const shortDay = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: TZ }) : '')

/**
 * For each of the order's boxes the customer was emailed about: whether that
 * email went. Empty when there are none, or they can't be read.
 */
export async function shipmentEmailNotes(orderId: string, shipmentIds: string[]): Promise<Record<string, ShipmentEmailNote>> {
  if (!shipmentIds.length) return {}
  try {
    const db = createAdminClient()
    const [notices, keyed] = await Promise.all([
      db.from('order_shipment_notices').select('fulfillment_id, outbox_id').eq('order_shopify_id', orderId),
      db.from('outbox').select('id, dedupe_key, status, sent_at').in('dedupe_key', shipmentIds.map(shipmentEmailKey)),
    ])
    const emailOf = new Map<string, string | null>()
    for (const n of (notices.error ? [] : (notices.data ?? [])) as { fulfillment_id: string; outbox_id: string | null }[]) emailOf.set(n.fulfillment_id, n.outbox_id)
    const rows = new Map<string, { status: string; sent_at: string | null }>()
    for (const r of (keyed.error ? [] : (keyed.data ?? [])) as { id: string; dedupe_key: string; status: string; sent_at: string | null }[]) {
      rows.set(r.id, r)
      const id = r.dedupe_key.slice('order.shipment:'.length)
      if (!emailOf.get(id)) emailOf.set(id, r.id)
    }
    const others = [...new Set([...emailOf.values()].filter((v): v is string => Boolean(v) && !rows.has(v!)))]
    if (others.length) {
      const { data } = await db.from('outbox').select('id, status, sent_at').in('id', others)
      for (const r of (data ?? []) as { id: string; status: string; sent_at: string | null }[]) rows.set(r.id, r)
    }
    const out: Record<string, ShipmentEmailNote> = {}
    const wanted = new Set(shipmentIds)
    for (const [shipment, outboxId] of emailOf) {
      const row = outboxId && wanted.has(shipment) ? rows.get(outboxId) : null
      if (!row) continue
      out[shipment] =
        row.status === 'sent'
          ? { label: `Customer emailed ${shortDay(row.sent_at)}`, tone: 'good' }
          : row.status === 'dead'
            ? { label: 'Email failed', tone: 'bad' }
            : row.status === 'dismissed'
              ? { label: 'Email not sent', tone: 'neutral' }
              : { label: 'Email waiting to go', tone: 'gold' }
    }
    return out
  } catch {
    return {}
  }
}
