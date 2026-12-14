import { randomUUID } from 'node:crypto'
import { sendEmail, type EmailMessage } from '@/lib/email/gmail'
import { deliverDue, queue } from '@/lib/outbox'
import { createAdminClient } from '@/lib/supabase/admin'
import { roofSummary, shippingCopy } from '@/lib/pricing/engine'
import { discountLabel, HANDOFF_LABEL, usd } from '@/lib/pricing/types'
import { SUPPORT_PHONE } from '@/lib/pro/config'
import { quoteUrl } from './token'
import type { QuoteRow } from './types'
import { DEMO_REFUSAL, demoCompanyRefusal, isDemoEmail } from '@/lib/contractor/demo'

/**
 * Quote emails, sent through the site's Gmail sender (src/lib/email/gmail):
 * the buyer's link, the reminder before the live offer ends and the refreshed
 * offer go to the buyer;
 * new quotes and handoffs go to Crazy Seal's lead inbox
 * (LEAD_NOTIFICATION_EMAIL) and the quote's sales rep. None of these throw:
 * they return whether the email went, and log why not.
 */

const SITE = () => (process.env.NEXT_PUBLIC_SITE_URL || 'https://crazyseal.com').replace(/\/$/, '')
const LEAD_INBOX = () => process.env.LEAD_NOTIFICATION_EMAIL || 'info@crazyseal.com'

function esc(v: string): string {
  return v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

/** "November 26 at 3:15 PM EST": when the live offer ends. */
const expiry = (iso: string) => {
  const d = new Date(iso)
  const day = d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'America/New_York' })
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York', timeZoneName: 'short' })
  return `${day} at ${time}`
}

function linesTable(q: QuoteRow): string {
  const rows = q.lines
    .map(
      (l) =>
        `<tr><td style="padding:6px 10px;border-bottom:1px solid #eee;">${esc(l.product_title)}<br><span style="color:#777;font-size:12px;">${esc(l.variant_title)}</span></td>` +
        `<td style="padding:6px 10px;border-bottom:1px solid #eee;text-align:center;">${l.quantity}</td>` +
        `<td style="padding:6px 10px;border-bottom:1px solid #eee;text-align:right;">${usd(l.line_total)}</td></tr>`,
    )
    .join('')
  const totals: [string, string][] = [['Full price', usd(q.subtotal_full)]]
  if (q.discount_total > 0) totals.push([discountLabel(q.tier_name, q.discount_pct), `−${usd(q.discount_total)}`])
  totals.push(['Shipping', q.shipping_total != null && q.shipping_total > 0 ? usd(q.shipping_total) : shippingCopy(q, { noCheckout: q.audience === 'public' })])
  totals.push(['Total', usd(q.total)])
  const foot = totals
    .map(([k, v], i) => `<tr><td colspan="2" style="padding:4px 10px;text-align:right;${i === totals.length - 1 ? 'font-weight:700;' : 'color:#555;'}">${esc(k)}</td><td style="padding:4px 10px;text-align:right;${i === totals.length - 1 ? 'font-weight:700;' : ''}">${esc(v)}</td></tr>`)
    .join('')
  return `<table style="border-collapse:collapse;width:100%;max-width:600px;font-size:14px;"><thead><tr style="background:#f4f6f8;"><th style="padding:6px 10px;text-align:left;">Material</th><th style="padding:6px 10px;">Qty</th><th style="padding:6px 10px;text-align:right;">Price</th></tr></thead><tbody>${rows}${foot}</tbody></table>`
}

function button(href: string, label: string): string {
  return `<p style="margin:20px 0;"><a href="${esc(href)}" style="display:inline-block;background:#5BA411;color:#fff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:999px;">${esc(label)}</a></p>`
}

function wrap(body: string): string {
  return `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111;line-height:1.5;max-width:640px;">${body}<p style="color:#777;font-size:12px;margin-top:24px;">Crazy Seal · questions? Reply to this email or call ${SUPPORT_PHONE}.</p></div>`
}

async function send(to: string | string[], subject: string, html: string, replyTo?: string): Promise<boolean> {
  try {
    await sendEmail({ to, subject, html, replyTo })
    return true
  } catch (err) {
    console.error(`[quote email] "${subject}" failed`, err)
    return false
  }
}

/** The rep's admin login, for copying them on their quotes. */
async function repEmail(repId: string | null): Promise<string | null> {
  if (!repId) return null
  const { data } = await createAdminClient().from('sales_reps').select('staff_email, is_active').eq('id', repId).maybeSingle()
  return data?.is_active && data.staff_email ? String(data.staff_email) : null
}

/** How many hours the quote's price holds: priced_at to expires_at (pricing_settings.offer_hours, 72). */
function lockHours(q: Pick<QuoteRow, 'priced_at' | 'expires_at'>): number {
  const ms = Date.parse(q.expires_at) - Date.parse(q.priced_at)
  return Number.isFinite(ms) && ms > 0 ? Math.round(ms / 3_600_000) : 72
}

/**
 * The price lock, first and loudest in a public buyer's email: a public quote has no checkout on
 * the site, so it says the price holds until expires_at and how to order before then.
 */
function priceLockBlock(q: QuoteRow): string {
  return (
    `<div style="background:#fff8dc;border:2px solid #f5c542;border-radius:14px;padding:14px 16px;margin:14px 0;max-width:600px;">` +
    `<p style="margin:0;font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#8a5a00;">${lockHours(q)}-hour price lock</p>` +
    `<p style="margin:4px 0 0;font-size:18px;font-weight:700;color:#002043;">Your price of ${esc(usd(q.total))} is locked until ${esc(expiry(q.expires_at))}.</p>` +
    `<p style="margin:4px 0 0;color:#333;">To order at this price, call your Crazy Seal sales rep at ${esc(SUPPORT_PHONE)} or reply to this email before then.</p>` +
    `</div>`
  )
}

/** The buyer's quote and link, as a message (for the outbox). */
export function quoteBuyerEmail(q: QuoteRow, intro?: string): EmailMessage {
  const first = q.name.split(/\s+/)[0] || 'there'
  // A public quote is ordered through a sales rep (no checkout), unless staff already sent its invoice.
  const lock = q.audience === 'public' && !(q.status === 'checkout' && q.invoice_url)
  const body =
    `<p>Hi ${esc(first)},</p>` +
    (lock
      ? `<p>${esc(intro ?? `Here’s your Crazy Seal quote ${q.number} for ${roofSummary(q.inputs)}.`)}</p>` + priceLockBlock(q)
      : `<p>${esc(intro ?? `Here’s your Crazy Seal quote ${q.number} for ${roofSummary(q.inputs)}. ${offerLine(q)}`)}</p>`) +
    linesTable(q) +
    button(quoteUrl(q.token), q.status === 'checkout' && q.invoice_url ? 'View quote and pay' : 'View your quote')
  const subject = lock ? `Your Crazy Seal quote ${q.number}: price locked for ${lockHours(q)} hours` : `Your Crazy Seal quote ${q.number}`
  return { to: q.email, subject, html: wrap(body) }
}

/** The buyer's quote and link. */
export async function emailQuoteToBuyer(q: QuoteRow, intro?: string): Promise<boolean> {
  const message = quoteBuyerEmail(q, intro)
  return send(message.to, message.subject, message.html)
}

/**
 * The staff copy of a quote, as a message (for the outbox). `link: false`
 * leaves out the button to the admin (a quote the contractor deleted has no
 * page left).
 */
export async function quoteStaffEmail(q: QuoteRow, headline: string, detail?: string, opts: { link?: boolean } = {}): Promise<EmailMessage> {
  const to = [LEAD_INBOX()]
  const rep = await repEmail(q.rep_id)
  if (rep && !to.includes(rep)) to.push(rep)
  const who = [q.name, q.company, q.email, q.phone].filter(Boolean).map((v) => esc(String(v))).join(' · ')
  const ship = q.ship_to ? [q.ship_to.street, q.ship_to.street2, q.ship_to.city, q.ship_to.state, q.ship_to.zip].filter(Boolean).join(', ') : ''
  const body =
    `<p><strong>${esc(headline)}</strong></p>` +
    (detail ? `<p>${esc(detail)}</p>` : '') +
    `<p>${who}<br>${esc(roofSummary(q.inputs))}${ship ? `<br>Ship to: ${esc(ship)}` : ''}${q.handoff ? `<br>Handoff: ${esc(HANDOFF_LABEL[q.handoff])}` : ''}</p>` +
    linesTable(q) +
    (opts.link === false ? '' : button(`${SITE()}/portal/admin/quotes/${q.id}/`, `Open ${q.number} in the admin`))
  return { to, subject: `${headline} · ${q.number} · ${q.name}`, html: wrap(body), replyTo: q.email }
}

/**
 * Lead inbox (and the rep): a new quote, a handoff or anything staff should act
 * on. Queued in the outbox and tried now, so if Gmail fails it is tried again
 * rather than lost. `key` names the request: the same key again is the same
 * email, not a second one. Without the outbox (migration 039 not applied) it is
 * sent directly, as before, once `withoutOutbox` (if given) says to. True when
 * it went now. `link: false` as in quoteStaffEmail.
 */
export async function emailStaff(
  q: QuoteRow,
  headline: string,
  detail?: string,
  opts: { key?: string; withoutOutbox?: () => Promise<boolean>; link?: boolean } = {},
): Promise<boolean> {
  // A View as demo's quote (src/lib/contractor/demo.ts) tells staff nothing: a demo freight quote, a
  // change, a delete. Only a company known to be a demo: a lookup that fails never loses a real email.
  if (isDemoEmail(q.email) || (await demoCompanyRefusal(q.contractor_id)) === DEMO_REFUSAL) return false
  const message = await quoteStaffEmail(q, headline, detail, { link: opts.link })
  const queued = await queue([{ kind: 'email', topic: 'quote.staff', dedupeKey: `quote:${q.id}:staff:${opts.key ?? randomUUID()}`, subject: { table: 'quotes', id: q.id }, payload: message }])
  if (!queued.queued) {
    if (opts.withoutOutbox && !(await opts.withoutOutbox())) return false
    return send(message.to, message.subject, message.html, message.replyTo)
  }
  if (!queued.ids.length) return false // the same request was queued already
  return (await deliverDue({ ids: queued.ids })).sent > 0
}

/** "Your price is a live offer (Live offer 10% off) until November 26 at 3:15 PM EST." */
function offerLine(q: QuoteRow): string {
  const off = q.discount_pct > 0 ? ` with ${discountLabel(q.tier_name, q.discount_pct)} off` : ''
  return `Your price${off} is a live offer, good until ${expiry(q.expires_at)}. After that we can refresh it at the day’s prices.`
}

/** Sent reminder_hours before the live offer ends. */
export function quoteReminderEmail(q: QuoteRow): EmailMessage {
  const first = q.name.split(/\s+/)[0] || 'there'
  const off = q.discount_pct > 0 ? ` (${discountLabel(q.tier_name, q.discount_pct)} off)` : ''
  // A public quote is ordered through a sales rep (no checkout on the site).
  const viaRep = q.audience === 'public' && !(q.status === 'checkout' && q.invoice_url)
  const body =
    `<p>Hi ${esc(first)},</p>` +
    (viaRep
      ? `<p>The ${lockHours(q)}-hour price lock on Crazy Seal quote ${esc(q.number)}${esc(off)} ends ${esc(expiry(q.expires_at))}. To order at this price, call your sales rep at ${esc(SUPPORT_PHONE)} or reply here before then.</p>`
      : `<p>Your live offer on Crazy Seal quote ${esc(q.number)}${esc(off)} ends ${esc(expiry(q.expires_at))}. Questions about coverage, colors or how to install? Reply here and a roofing specialist will help.</p>`) +
    linesTable(q) +
    button(quoteUrl(q.token), viaRep ? 'View your quote' : 'Finish your order')
  return { to: q.email, subject: `Your Crazy Seal offer ends soon (${q.number})`, html: wrap(body) }
}

export async function emailReminder(q: QuoteRow): Promise<boolean> {
  const message = quoteReminderEmail(q)
  return send(message.to, message.subject, message.html)
}

/** The offer ended and the cron refreshed the quote at today's prices: a new live offer of `hours`. */
export function quoteReofferEmail(q: QuoteRow, hours: number): EmailMessage {
  const first = q.name.split(/\s+/)[0] || 'there'
  const off = q.discount_pct > 0 ? `, with ${discountLabel(q.tier_name, q.discount_pct)} off` : ''
  const body =
    `<p>Hi ${esc(first)},</p>` +
    `<p>Your last offer on Crazy Seal quote ${esc(q.number)} ended, so we’ve priced it again at today’s prices${esc(off)}. This new offer is good for ${hours} hours, until ${esc(expiry(q.expires_at))}.</p>` +
    linesTable(q) +
    button(quoteUrl(q.token), 'See your new price')
  return { to: q.email, subject: `A new price on your Crazy Seal quote ${q.number}`, html: wrap(body) }
}

export async function emailReoffer(q: QuoteRow, hours: number): Promise<boolean> {
  const message = quoteReofferEmail(q, hours)
  return send(message.to, message.subject, message.html)
}

// ─── Staff send and order confirmation (the phone-call flow) ─────────────

/** "Dec 10": a short date for subjects, Crazy Seal's time. */
const shortDay = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' })

/**
 * How the buyer of a sent quote orders: pay its invoice (`pay`), or, with no invoice, Crazy Seal
 * invoices them (`terms`, a contractor on payment terms) or their rep places the order (`rep`).
 */
export type SentHow = 'pay' | 'terms' | 'rep'

/** The price lock when staff send the quote: the same gold box as a public buyer's, saying how to order before it ends. */
function sentLockBlock(q: QuoteRow, how: SentHow): string {
  const order =
    how === 'pay'
      ? 'Pay by then to keep this price. The button below takes you to secure checkout.'
      : how === 'terms'
        ? 'Crazy Seal will invoice you for this order, at this price.'
        : `To order at this price, call your Crazy Seal sales rep at ${SUPPORT_PHONE} or reply to this email before then.`
  return (
    `<div style="background:#fff8dc;border:2px solid #f5c542;border-radius:14px;padding:14px 16px;margin:14px 0;max-width:600px;">` +
    `<p style="margin:0;font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#8a5a00;">${lockHours(q)}-hour price lock</p>` +
    `<p style="margin:4px 0 0;font-size:18px;font-weight:700;color:#002043;">Your price of ${esc(usd(q.total))} is locked until ${esc(expiry(q.expires_at))}.</p>` +
    `<p style="margin:4px 0 0;color:#333;">${esc(order)}</p>` +
    `</div>`
  )
}

/**
 * The quote a sales rep sends (Admin > Quotes > New quote, and Resend on
 * the quote's page): the 72-hour price lock first, the materials, then the
 * pay link (the Shopify invoice of the quote's current revision) and a link
 * to the quote's own page. Without an invoice (payment terms, or one staff
 * still have to finish) it says how they'll order instead. Replies go to the
 * rep when the quote has one.
 */
export function quoteSentEmail(q: QuoteRow, opts: { payUrl: string | null; how: SentHow; repName?: string | null; replyTo?: string | null }): EmailMessage {
  const first = q.name.split(/\s+/)[0] || 'there'
  const rep = opts.repName?.trim().split(/\s+/)[0]
  const pay = opts.how === 'pay' && opts.payUrl
  const body =
    `<p>Hi ${esc(first)},</p>` +
    `<p>Here’s your Crazy Seal quote ${esc(q.number)} for ${esc(roofSummary(q.inputs))}.${rep ? ` ${esc(rep)} from Crazy Seal put it together for you.` : ''}</p>` +
    sentLockBlock(q, pay ? 'pay' : opts.how === 'terms' ? 'terms' : 'rep') +
    linesTable(q) +
    (pay
      ? button(opts.payUrl!, `Pay now · ${usd(q.total)}`) + `<p style="margin:-8px 0 16px;font-size:13px;"><a href="${esc(quoteUrl(q.token))}" style="color:#125F97;">Or view your quote online</a></p>`
      : button(quoteUrl(q.token), 'View your quote'))
  const subject = `Your Crazy Seal quote ${q.number}: ${usd(q.total)}, price locked until ${shortDay(q.expires_at)}`
  return { to: q.email, subject, html: wrap(body), ...(opts.replyTo ? { replyTo: opts.replyTo } : {}) }
}

/** Sends quoteSentEmail now (not through the outbox): the rep is told at once whether it went. */
export async function emailQuoteSent(q: QuoteRow, opts: Parameters<typeof quoteSentEmail>[1]): Promise<boolean> {
  const message = quoteSentEmail(q, opts)
  return send(message.to, message.subject, message.html, message.replyTo)
}

/** The rep's name and login, to sign a sent quote and take the buyer's replies. */
export async function quoteRep(repId: string | null): Promise<{ name: string | null; email: string | null }> {
  if (!repId) return { name: null, email: null }
  const { data } = await createAdminClient().from('sales_reps').select('name, staff_email, is_active').eq('id', repId).maybeSingle()
  if (!data?.is_active) return { name: null, email: null }
  return { name: data.name ? String(data.name) : null, email: data.staff_email ? String(data.staff_email) : null }
}

/**
 * The notice that an order can come in pieces, in bold (the 2026-12-08 meeting: FedEx often
 * delivers one order in several boxes on different days). The words are thread 6's shared copy
 * (SEPARATE_BOXES_HEADLINE in src/lib/orders/notice.ts on its branch); after both are merged this
 * can be its separateBoxesNoticeHtml().
 */
export const SEPARATE_BOXES_HEADLINE = 'Your order may arrive in more than one box, on different days.'

function separateBoxesBlock(): string {
  return `<p style="margin:14px 0;padding:12px 14px;border-left:4px solid #125F97;background:#f4f6f8;font-size:15px;font-weight:700;color:#002043;max-width:600px;">${esc(SEPARATE_BOXES_HEADLINE)}</p>`
}

/** The public warranty form (the Register card on /warranty/ opens from this address). */
export const WARRANTY_REGISTER_URL = () => `${SITE()}/warranty/#warranty-form`

/**
 * The second order link under the "Track your order" button: Shopify's order status page, in the
 * small grey note and link style of the on-its-way email (src/lib/orders/shipment-email.ts).
 */
function shopifyStatusLine(href: string): string {
  return `<p style="margin:0 0 16px;font-size:13px;color:#555;">You can also see your order on <a href="${esc(href)}" target="_blank" rel="noopener noreferrer" style="color:#125F97;font-weight:bold;">Shopify’s order status page</a>.</p>`
}

/**
 * Sent once when a quote staff sent is paid (src/lib/quotes/confirmation):
 * thanks, the order number, a link to follow the order and its tracking
 * (`trackUrl`: our order page, from orderLinks) with Shopify's order status
 * page under it (`shopifyUrl`), the separate-boxes notice, and how to
 * register the roof's warranty once it's done, with the order number the
 * warranty form asks for.
 */
export function quoteOrderConfirmationEmail(q: QuoteRow, order: { name: string; trackUrl: string | null; shopifyUrl?: string | null }, opts: { replyTo?: string | null } = {}): EmailMessage {
  const first = q.name.split(/\s+/)[0] || 'there'
  const body =
    `<p>Hi ${esc(first)},</p>` +
    `<p>Thank you for your order! We’ve received your payment for Crazy Seal order <strong>${esc(order.name)}</strong> (quote ${esc(q.number)}).</p>` +
    separateBoxesBlock() +
    (order.trackUrl
      ? `<p>Follow your order and every tracking number here:</p>` +
        button(order.trackUrl, 'Track your order') +
        (order.shopifyUrl && order.shopifyUrl !== order.trackUrl ? shopifyStatusLine(order.shopifyUrl) : '')
      : `<p>We’ll email your tracking numbers as soon as your order ships.</p>`) +
    `<p style="margin-top:22px;"><strong>Register your warranty.</strong> Once your roof is done, register it with your before and after photos. The form asks for your order number: <strong>${esc(order.name)}</strong>.</p>` +
    button(WARRANTY_REGISTER_URL(), 'Register your warranty') +
    `<p style="margin-top:22px;color:#555;">What you ordered:</p>` +
    linesTable(q)
  return { to: q.email, subject: `Thank you! Your Crazy Seal order ${order.name} is confirmed`, html: wrap(body), ...(opts.replyTo ? { replyTo: opts.replyTo } : {}) }
}
