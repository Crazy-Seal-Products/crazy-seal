import Link from 'next/link'
import { ArrowUpRight, CheckCircle2, Clock, HelpCircle, Mail, MapPin, Package, PackageCheck, Phone, Receipt, ShieldCheck, Truck } from 'lucide-react'
import { Container } from '@/lib/design-system'
import { SUPPORT_EMAIL, SUPPORT_PHONE, SUPPORT_PHONE_TEL } from '@/lib/pro/config'
import type { CustomerOrderView } from '@/lib/orders/customer-order'
import { SeparateBoxesNotice } from './SeparateBoxesNotice'
import { isDone, lastExpectedDelivery, needsAttention, separateBoxesNoticeApplies, SHIPMENT_STEPS, stepOf, type Shipment } from '@/lib/orders/shipments'

/**
 * The customer's order page (/order-status/<id>/?t=…): where the order is,
 * box by box, phone first. Drawn on the server from the local copy of
 * Shopify (src/lib/orders/customer-order.ts); the only script is the site's own.
 */

const TZ = 'America/New_York'
const dayFmt = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: TZ })
const dayLongFmt = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: TZ })
const scanFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: TZ, timeZoneName: 'short' })

const dayYearFmt = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: TZ })
const yearFmt = new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone: TZ })
/** "Tue, Dec 8", with the year when it isn't this year in Eastern time, as the date is shown (old orders go back to 2019). */
const day = (iso: string | null) => {
  if (!iso) return null
  const d = new Date(iso)
  return (yearFmt.format(d) === yearFmt.format(new Date()) ? dayFmt : dayYearFmt).format(d)
}

function money(value: number | null, currency: string) {
  if (value == null) return '—'
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency || 'USD' }).format(value)
}

function ago(iso: string | null, now: number): string | null {
  if (!iso) return null
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000))
  if (minutes < 2) return 'just now'
  if (minutes < 60) return `${minutes} minutes ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`
  const days = Math.round(hours / 24)
  return `${days} day${days === 1 ? '' : 's'} ago`
}

const STATE_TONE: Record<string, string> = {
  delivered: 'bg-accent text-white',
  partly_delivered: 'bg-highlight text-primary',
  on_its_way: 'bg-white text-primary',
  partly_shipped: 'bg-highlight text-primary',
  preparing: 'bg-white/15 text-white ring-1 ring-white/30',
  label_created: 'bg-white/15 text-white ring-1 ring-white/30',
  shipped: 'bg-white text-primary',
  no_details: 'bg-white/15 text-white ring-1 ring-white/30',
  cancelled: 'bg-red-100 text-red-800',
}

function stagePill(s: Shipment) {
  const tone = isDone(s.stage)
    ? 'bg-accent/15 text-accent-dark ring-accent/30'
    : needsAttention(s.stage)
      ? 'bg-amber-100 text-amber-900 ring-amber-300'
      : 'bg-secondary/10 text-secondary-dark ring-secondary/25'
  return <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold ring-1 ${tone}`}>{s.label}</span>
}

/** `step` is -1 while only the label is made (nothing has left yet). */
function Steps({ step, attention }: { step: number; attention: boolean }) {
  return (
    <ol className="mt-3 grid grid-cols-4 gap-1.5" aria-label={step < 0 ? 'Label made, not shipped yet' : `${SHIPMENT_STEPS[step]}: step ${step + 1} of ${SHIPMENT_STEPS.length}`}>
      {SHIPMENT_STEPS.map((label, i) => (
        <li key={label} className="min-w-0">
          <span className={`block h-1.5 rounded-full ${i <= step ? (attention && i === step ? 'bg-amber-500' : 'bg-accent') : 'bg-gray-200'}`} />
          <span className={`mt-1 block text-[11px] leading-tight [overflow-wrap:anywhere] sm:text-xs ${i <= step ? 'font-semibold text-gray-900' : 'text-gray-500'}`}>{label}</span>
        </li>
      ))}
    </ol>
  )
}

function ShipmentCard({ s, index, count }: { s: Shipment; index: number; count: number }) {
  const when = isDone(s.stage)
    ? s.deliveredAt
      ? `Delivered ${day(s.deliveredAt)}`
      : 'Delivered'
    : s.estimatedDeliveryAt
      ? `Expected ${day(s.estimatedDeliveryAt)}`
      : s.shippedAt
        ? `${s.stage === 'preparing' ? 'Label created' : 'Shipped'} ${day(s.shippedAt)}`
        : null
  return (
    <li className="rounded-2xl bg-white p-4 ring-1 ring-black/[0.07] sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-gray-500">
            Box {index + 1}
            {count > 1 ? ` of ${count}` : ''}
            {s.carrier ? ` · ${s.carrier}` : ''}
          </p>
          {when && <p className="mt-0.5 text-lg font-extrabold text-primary">{when}</p>}
        </div>
        {stagePill(s)}
      </div>
      <Steps step={s.stage === 'preparing' ? -1 : stepOf(s.stage)} attention={needsAttention(s.stage)} />
      {s.stale && s.packages.length > 0 && (
        <p className="mt-3 text-sm text-gray-600">
          No tracking update since {day(s.stale.lastUpdateAt) ?? 'long ago'}. If this box never arrived, call us and we’ll look into it.
        </p>
      )}

      {s.packages.length > 0 ? (
        <ul className="mt-4 grid gap-2">
          {s.packages.map((p) => (
            <li key={p.number}>
              {p.url ? (
                <a
                  href={p.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex min-h-11 items-center justify-between gap-3 rounded-xl bg-primary px-4 py-2.5 text-white transition hover:bg-primary-dark focus-visible:outline-offset-2"
                >
                  <span className="min-w-0">
                    <span className="block text-[11px] font-semibold uppercase tracking-[0.12em] text-white/70">Track on {p.carrier ?? 'the carrier’s site'}</span>
                    <span className="block font-mono text-sm font-semibold [overflow-wrap:anywhere]">{p.number}</span>
                  </span>
                  <ArrowUpRight className="h-5 w-5 shrink-0" aria-hidden="true" />
                </a>
              ) : (
                <p className="rounded-xl bg-gray-50 px-4 py-2.5 ring-1 ring-black/5">
                  <span className="block text-[11px] font-semibold uppercase tracking-[0.12em] text-gray-500">Tracking number{p.carrier ? ` (${p.carrier})` : ''}</span>
                  <span className="block font-mono text-sm font-semibold text-gray-900 [overflow-wrap:anywhere]">{p.number}</span>
                </p>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-sm text-gray-600">No tracking number is on file for this box. Call us if you need to know where it is.</p>
      )}

      {s.items.length > 0 && (
        <div className="mt-4">
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-gray-500">In this box</p>
          <ul className="mt-1.5 space-y-1 text-sm text-gray-800">
            {s.items.map((it, i) => (
              <li key={`${it.title}-${i}`} className="flex gap-2">
                <span className="font-semibold tabular-nums">{it.quantity} ×</span>
                <span className="min-w-0">
                  {it.title}
                  {it.variant && <span className="text-gray-500"> · {it.variant}</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {s.events.length > 0 && (
        <details className="group mt-4 rounded-xl bg-gray-50 ring-1 ring-black/5">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-4 py-2.5 text-sm font-semibold text-primary [&::-webkit-details-marker]:hidden">
            {s.stale ? (
              // Gone quiet: the last scan is long out of date, so it isn't shown as where the box is.
              <span>Past scans</span>
            ) : (
              <span>
                Latest: {s.events[0].message ?? s.events[0].label}
                {s.events[0].location ? <span className="font-normal text-gray-600"> · {s.events[0].location}</span> : null}
              </span>
            )}
            <span className="shrink-0 text-xs font-bold text-secondary group-open:hidden">See recent scans</span>
            <span className="hidden shrink-0 text-xs font-bold text-secondary group-open:inline">Hide</span>
          </summary>
          <ol className="relative mx-4 mb-4 mt-1 border-l-2 border-gray-200 pl-4">
            {s.events.map((e, i) => (
              <li key={`${e.at}-${i}`} className="relative pb-3 last:pb-0">
                <span className={`absolute -left-[1.4rem] top-1.5 h-2.5 w-2.5 rounded-full ring-2 ring-gray-50 ${i === 0 ? 'bg-accent' : 'bg-gray-300'}`} aria-hidden="true" />
                <p className="text-sm font-semibold text-gray-900">{e.message ?? e.label}</p>
                <p className="text-xs text-gray-600">{[e.at ? scanFmt.format(new Date(e.at)) : null, e.location].filter(Boolean).join(' · ')}</p>
              </li>
            ))}
          </ol>
        </details>
      )}
    </li>
  )
}

export function OrderStatusView({ order, now, warrantyUrl, trackUrl }: { order: CustomerOrderView; now: number; warrantyUrl: string; trackUrl: string }) {
  const { summary } = order
  const expected = lastExpectedDelivery(order.shipments)
  const unshipped = order.items.filter((i) => i.unshipped > 0)
  // Only labels so far (or labels made long ago and never scanned): not shipped.
  const labelsOnly = order.shipments.length > 0 && order.shipments.every((b) => b.stage === 'preparing')
  const overallStep = order.cancelled ? -1 : summary.state === 'delivered' ? 2 : labelsOnly ? 0 : summary.state === 'shipped' || order.shipments.length ? 1 : 0
  const mailto = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`Order ${order.name}`)}`

  return (
    <Container size="lg" className="py-6 sm:py-10">
      <div className="mx-auto grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-4 sm:gap-5">
        {/* Where the order is */}
        <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-primary to-primary-dark p-5 text-white shadow-[0_30px_60px_-30px_rgb(0_32_67/0.45)] ring-1 ring-white/10 sm:p-7">
          <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-secondary/40 blur-3xl" />
          <div className="relative">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-highlight">Your Crazy Seal order</p>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2">
              <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Order {order.name}</h1>
              <span className={`inline-flex items-center rounded-full px-3 py-1 text-sm font-extrabold ${STATE_TONE[summary.state] ?? 'bg-white text-primary'}`}>{summary.label}</span>
            </div>
            <p className="mt-1 text-sm text-white/75">{order.placedAt ? `Placed ${dayLongFmt.format(new Date(order.placedAt))}` : 'Placed with Crazy Seal'}</p>
            <p className="mt-4 text-base font-semibold sm:text-lg">{summary.detail}</p>
            {!order.cancelled && (
              <>
                {summary.boxes > 0 && (
                  <p className="mt-1 text-sm text-white/80">
                    {summary.boxes} box{summary.boxes === 1 ? '' : 'es'} {summary.state === 'label_created' ? 'packed, waiting for pickup' : labelsOnly ? 'with a label, never scanned' : 'shipped'}
                    {summary.delivered ? ` · ${summary.delivered} delivered` : ''}
                    {expected && summary.state !== 'delivered' ? ` · the last expected ${day(expected)}` : ''}
                  </p>
                )}
                <ol className="mt-5 grid grid-cols-3 gap-2" aria-label="Order progress">
                  {['Ordered', 'Shipped', 'Delivered'].map((label, i) => (
                    <li key={label}>
                      <span className={`block h-2 rounded-full ${i <= overallStep ? 'bg-highlight' : 'bg-white/20'}`} />
                      <span className={`mt-1.5 flex items-center gap-1 text-xs ${i <= overallStep ? 'font-bold text-white' : 'text-white/60'}`}>
                        {i <= overallStep && <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />}
                        {label}
                      </span>
                    </li>
                  ))}
                </ol>
              </>
            )}
          </div>
        </section>

        {/* Not on an old order that's long done (no shipping details, or tracking gone quiet): it's no longer news. */}
        {separateBoxesNoticeApplies(summary.state) && <SeparateBoxesNotice emphasis={summary.multipleBoxes} />}

        {/* Each box */}
        {!order.cancelled && (
          <section aria-labelledby="boxes-heading">
            <h2 id="boxes-heading" className="flex items-center gap-2 px-1 text-lg font-extrabold text-primary">
              <Truck className="h-5 w-5 text-secondary" aria-hidden="true" />
              {order.shipments.length > 1 ? `Your ${order.shipments.length} shipments` : 'Your shipment'}
            </h2>
            {order.shipments.length ? (
              <ul className="mt-3 grid gap-3">
                {order.shipments.map((s, i) => (
                  <ShipmentCard key={s.id} s={s} index={i} count={order.shipments.length} />
                ))}
              </ul>
            ) : (
              <div className="mt-3 flex items-start gap-3 rounded-2xl bg-white p-4 ring-1 ring-black/[0.07] sm:p-5">
                <Clock className="mt-0.5 h-5 w-5 shrink-0 text-secondary" aria-hidden="true" />
                <p className="text-sm text-gray-700">
                  {summary.state === 'shipped' ? (
                    <>
                      <strong className="text-primary">{summary.label}.</strong> Tracking numbers for this order aren’t on file here. Call us if you need help with it.
                    </>
                  ) : summary.state === 'no_details' ? (
                    <>
                      <strong className="text-primary">No shipping details on file.</strong> Call us if you need help with this order.
                    </>
                  ) : (
                    <>
                      <strong className="text-primary">Not shipped yet.</strong> We’ll email you when it ships, and every tracking number will show here.
                    </>
                  )}
                </p>
              </div>
            )}
            {unshipped.length > 0 && order.shipments.length > 0 && (
              <div className="mt-3 rounded-2xl bg-white p-4 ring-1 ring-dashed ring-black/10 sm:p-5">
                <p className="flex items-center gap-2 text-sm font-bold text-primary">
                  <Package className="h-4 w-4 text-secondary" aria-hidden="true" /> Still to ship
                </p>
                <ul className="mt-1.5 space-y-1 text-sm text-gray-800">
                  {unshipped.map((it, i) => (
                    <li key={`${it.title}-${i}`}>
                      <span className="font-semibold tabular-nums">{it.unshipped} ×</span> {it.title}
                      {it.variant && <span className="text-gray-500"> · {it.variant}</span>}
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-gray-600">
                  {summary.state === 'shipped'
                    ? 'These were never marked shipped. If you’re missing anything, call us.'
                    : 'These ship separately. Their tracking numbers will show here when they do.'}
                </p>
              </div>
            )}
          </section>
        )}

        {/* What was ordered */}
        <section aria-labelledby="items-heading" className="rounded-3xl bg-white p-5 ring-1 ring-black/[0.07] sm:p-6">
          <h2 id="items-heading" className="flex items-center gap-2 text-lg font-extrabold text-primary">
            <Receipt className="h-5 w-5 text-secondary" aria-hidden="true" /> What you ordered
          </h2>
          <ul className="mt-3 divide-y divide-gray-100">
            {order.items.map((it, i) => (
              <li key={`${it.title}-${i}`} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                <span className="min-w-0">
                  <span className="font-semibold text-gray-900">{it.title}</span>
                  {it.variant && <span className="block text-gray-500">{it.variant}</span>}
                </span>
                <span className="shrink-0 text-right tabular-nums">
                  <span className="block text-gray-500">× {it.quantity}</span>
                  {it.total != null && <span className="block font-semibold text-gray-900">{money(it.total, order.currency)}</span>}
                </span>
              </li>
            ))}
          </ul>
          <dl className="mt-2 space-y-1.5 border-t border-gray-100 pt-3 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-gray-600">
                Subtotal
                {order.totals.discountsIncluded != null && <span className="block text-xs text-accent-dark">after {money(order.totals.discountsIncluded, order.currency)} in discounts</span>}
              </dt>
              <dd className="tabular-nums">{money(order.totals.subtotal, order.currency)}</dd>
            </div>
            {Number(order.totals.discounts ?? 0) > 0 && (
              <div className="flex justify-between gap-3">
                <dt className="text-gray-600">Discounts</dt>
                <dd className="tabular-nums text-accent-dark">−{money(order.totals.discounts, order.currency)}</dd>
              </div>
            )}
            <div className="flex justify-between gap-3">
              <dt className="text-gray-600">Shipping</dt>
              <dd className="tabular-nums">{money(order.totals.shipping, order.currency)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-gray-600">Tax</dt>
              <dd className="tabular-nums">{money(order.totals.tax, order.currency)}</dd>
            </div>
            {Number(order.totals.refunded ?? 0) > 0 && (
              <div className="flex justify-between gap-3">
                <dt className="text-gray-600">Refunded</dt>
                <dd className="tabular-nums">−{money(order.totals.refunded, order.currency)}</dd>
              </div>
            )}
            <div className="flex justify-between gap-3 border-t border-gray-100 pt-2 text-base font-extrabold text-primary">
              <dt>Total</dt>
              <dd className="tabular-nums">{money(order.totals.total, order.currency)}</dd>
            </div>
          </dl>
          <p className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <span className="font-semibold text-gray-700">Payment:</span>
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ring-1 ${order.payment.status === 'PAID' ? 'bg-accent/15 text-accent-dark ring-accent/30' : 'bg-gray-100 text-gray-800 ring-gray-200'}`}>
              {order.payment.label}
            </span>
            {order.payment.balanceDue != null && <span className="text-gray-700">· {money(order.payment.balanceDue, order.currency)} still due</span>}
          </p>
          {order.shipTo?.place && (
            <p className="mt-2 flex items-center gap-2 text-sm text-gray-700">
              <MapPin className="h-4 w-4 shrink-0 text-gray-400" aria-hidden="true" />
              Shipping to {order.shipTo.name ? `${order.shipTo.name}, ` : ''}
              {order.shipTo.place}
            </p>
          )}
        </section>

        {/* Warranty */}
        <section className="flex flex-col gap-4 rounded-3xl bg-gradient-to-br from-accent/10 to-white p-5 ring-1 ring-accent/25 sm:flex-row sm:items-center sm:p-6">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-accent text-white">
            <ShieldCheck className="h-6 w-6" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-extrabold text-primary">Register your 50-year warranty</h2>
            <p className="mt-0.5 text-sm text-gray-700">
              Once your roof is done, register it with before and after photos. Have your order number, <strong>{order.name}</strong>, handy.
            </p>
          </div>
          <a href={warrantyUrl} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-sm font-bold text-white transition hover:bg-accent-dark">
            Register my warranty <PackageCheck className="h-4 w-4" aria-hidden="true" />
          </a>
        </section>

        {/* Help */}
        <section aria-labelledby="help-heading" className="rounded-3xl bg-white p-5 ring-1 ring-black/[0.07] sm:p-6">
          <h2 id="help-heading" className="flex items-center gap-2 text-lg font-extrabold text-primary">
            <HelpCircle className="h-5 w-5 text-secondary" aria-hidden="true" /> Need help with your order?
          </h2>
          <p className="mt-1 text-sm text-gray-700">Only part of it arrived, something’s damaged, or a box seems stuck? We’re here Monday to Friday, 9 AM to 6 PM Eastern.</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <a href={`tel:+1${SUPPORT_PHONE_TEL}`} className="flex min-h-11 items-center gap-3 rounded-xl bg-gray-50 px-4 py-2.5 text-sm font-semibold text-primary ring-1 ring-black/5 hover:bg-gray-100">
              <Phone className="h-4 w-4 text-secondary" aria-hidden="true" /> Call {SUPPORT_PHONE}
            </a>
            <a href={mailto} className="flex min-h-11 items-center gap-3 rounded-xl bg-gray-50 px-4 py-2.5 text-sm font-semibold text-primary ring-1 ring-black/5 hover:bg-gray-100">
              <Mail className="h-4 w-4 text-secondary" aria-hidden="true" /> Email {SUPPORT_EMAIL}
            </a>
          </div>
          <p className="mt-3 text-xs text-gray-500">
            Updated {ago(order.syncedAt, now) ?? 'recently'}. This page follows your boxes as they move. Bookmark it, or{' '}
            <Link href={trackUrl} className="font-semibold text-secondary underline underline-offset-2">
              look up another order
            </Link>
            .
          </p>
        </section>
      </div>
    </Container>
  )
}
