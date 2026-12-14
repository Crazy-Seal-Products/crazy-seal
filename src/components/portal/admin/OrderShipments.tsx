import { ExternalLink, Truck } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { dateShort, dateTime } from '@/lib/portal/admin/format'
import type { ShipmentEmailNote } from '@/lib/orders/shipment-email'
import { boxesOf, deliverySummary, isDone, needsAttention, type Shipment, type ShipmentStage } from '@/lib/orders/shipments'
import { Badge, Empty, HelpLabel } from './ui'

/**
 * Every box sent for an order, for staff: the carrier, each tracking number
 * (a link to the carrier's tracking page), where the box is, when it shipped
 * and arrived (or is expected), what's in it, and the carrier's scans. The
 * same shipments the customer sees on their order page
 * (src/lib/orders/shipments.ts), plus cancelled ones, faded.
 */

type Tone = 'good' | 'warn' | 'bad' | 'neutral' | 'info' | 'gold'

export function stageTone(stage: ShipmentStage): Tone {
  if (isDone(stage)) return 'good'
  if (stage === 'problem') return 'bad'
  if (needsAttention(stage)) return 'warn'
  if (stage === 'out_for_delivery') return 'gold'
  if (stage === 'cancelled') return 'neutral'
  return 'info'
}

export function OrderShipments({
  shipments,
  fulfillmentStatus,
  cancelled,
  unshipped,
  placedAt,
  emails,
}: {
  shipments: Shipment[]
  fulfillmentStatus: string | null
  cancelled: boolean
  unshipped: number
  /** When the order was placed: an old order with no shipment on file says so instead of "Getting ready to ship". */
  placedAt?: string | null
  /** The "on its way" email for each shipment, by its id, when there is one. */
  emails?: Record<string, ShipmentEmailNote>
}) {
  const summary = deliverySummary({ fulfillmentStatus, cancelled, unshipped, placedAt }, shipments)
  if (!shipments.length) {
    return (
      <Empty>
        {cancelled
          ? 'Cancelled before it shipped.'
          : summary.state === 'shipped'
            ? `Shopify marks this order ${summary.label.toLowerCase()}, but has no shipment or tracking number for it (older orders were sometimes marked by hand).`
            : summary.state === 'no_details'
              ? 'Shopify never marked this order shipped, and it’s too old to still be waiting. Check Shopify or your own records.'
              : 'Not shipped yet. Tracking numbers show here as soon as Thermo ships a box.'}
      </Empty>
    )
  }
  // One line per box (Shopify's fulfillments that share a tracking number are one box), then any
  // cancelled ones, faded.
  const rows = [...boxesOf(shipments).map((s, i) => ({ s, label: `Box ${i + 1}` })), ...shipments.filter((s) => s.cancelled).map((s) => ({ s, label: 'Cancelled shipment' }))]

  return (
    <div>
      <p className="flex flex-wrap items-center gap-2 border-b border-adm-line-soft px-3 py-2 text-[12.5px]">
        <Badge tone={summary.state === 'delivered' ? 'good' : summary.state === 'cancelled' ? 'bad' : summary.moreToShip || summary.state === 'label_created' ? 'gold' : 'info'}>{summary.label}</Badge>
        <span className="text-adm-text">
          {summary.boxes} box{summary.boxes === 1 ? '' : 'es'}
          {summary.delivered ? ` · ${summary.delivered} delivered` : ''}
          {summary.moreToShip ? ` · ${unshipped} unit${unshipped === 1 ? '' : 's'} still to ship` : ''}
        </span>
      </p>
      <ul className="divide-y divide-adm-line-soft">
        {rows.map(({ s, label }) => {
          const email = s.fulfillmentIds.map((id) => emails?.[id]).find(Boolean)
          return (
            <li key={s.id} className={twMerge('px-3 py-2 text-[12.5px]', s.cancelled && 'opacity-55')}>
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <Truck className="h-4 w-4 shrink-0 text-adm-blue-bright" aria-hidden="true" />
                <span className="font-semibold text-adm-ink">
                  {label}
                  {s.name && <span className="ml-1 font-normal text-adm-muted">{s.name}</span>}
                </span>
                <Badge tone={stageTone(s.stage)}>{s.label}</Badge>
                {s.packages.map((p) =>
                  p.url ? (
                    <a
                      key={p.number}
                      href={p.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-adm-blue-bright [overflow-wrap:anywhere] hover:underline"
                      title={`Open ${p.carrier ?? 'the carrier'}’s tracking page`}
                    >
                      {p.carrier ?? 'Tracking'} {p.number}
                      <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                    </a>
                  ) : (
                    <span key={p.number} className="text-adm-text [overflow-wrap:anywhere]">
                      {p.carrier ?? 'Tracking'} {p.number}
                    </span>
                  ),
                )}
                {!s.packages.length && <span className="text-adm-muted">No tracking number</span>}
                {email && <Badge tone={email.tone} dot={false}>{email.label}</Badge>}
              </div>
              <p className="mt-0.5 flex flex-wrap gap-x-3 text-[11.5px] text-adm-muted">
                {s.shippedAt && <span>Shipped {dateShort(s.shippedAt)}</span>}
                {s.deliveredAt ? (
                  <span className="text-adm-text">Delivered {dateTime(s.deliveredAt)}</span>
                ) : (
                  s.estimatedDeliveryAt && (
                    <HelpLabel help="The carrier’s own estimate. It can change as the box moves.">
                      <span className="text-adm-text">Expected {dateShort(s.estimatedDeliveryAt)}</span>
                    </HelpLabel>
                  )
                )}
                {s.items.length > 0 && <span>{s.items.map((it) => `${it.quantity} × ${it.title}${it.variant ? ` (${it.variant})` : ''}`).join(', ')}</span>}
                {s.stale && (
                  <HelpLabel help="This box hasn’t had a tracking update in over a month, so it shows as Shipped. In brackets is what Shopify last said about it.">
                    <span>
                      No tracking update since {s.stale.lastUpdateAt ? dateShort(s.stale.lastUpdateAt) : 'long ago'} ({s.stale.was})
                    </span>
                  </HelpLabel>
                )}
              </p>
              {s.events.length > 0 && (
                <details className="group mt-1">
                  <summary className="cursor-pointer list-none text-[11.5px] text-adm-soft hover:text-adm-ink [&::-webkit-details-marker]:hidden">
                    <span className="text-adm-muted">Latest scan:</span> {s.events[0].message ?? s.events[0].label}
                    {s.events[0].location ? ` · ${s.events[0].location}` : ''}
                    {s.events[0].at ? ` · ${dateTime(s.events[0].at)}` : ''}
                    <span className="ml-1.5 font-medium text-adm-blue-bright group-open:hidden">Latest {s.events.length} scans</span>
                  </summary>
                  <ol className="mt-1 space-y-0.5 border-l border-adm-line pl-2.5 text-[11.5px]">
                    {s.events.map((e, n) => (
                      <li key={`${e.at}-${n}`} className="text-adm-text">
                        <span className="text-adm-muted">{e.at ? dateTime(e.at) : '—'}</span> · {e.message ?? e.label}
                        {e.location ? <span className="text-adm-muted"> · {e.location}</span> : null}
                      </li>
                    ))}
                  </ol>
                </details>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** A short tracking cell for order lists: each box's tracking number as a link, at most `max`. */
export function TrackingLinks({ shipments, max = 2 }: { shipments: Shipment[]; max?: number }) {
  // boxesOf: split boxes once, and a box gone quiet for a month shows as shipped, not as Shopify's last word.
  const packages = boxesOf(shipments)
    .flatMap((s) => s.packages.map((p) => ({ ...p, stage: s.stage })))
    .filter((p, i, all) => all.findIndex((q) => q.number === p.number) === i)
  if (!packages.length) return <span className="text-adm-faint">—</span>
  const shown = packages.slice(0, max)
  return (
    <span className="flex flex-col items-start gap-0.5">
      {shown.map((p) =>
        p.url ? (
          <a key={p.number} href={p.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-adm-blue-bright hover:underline" title={`${p.carrier ?? 'Tracking'} ${p.number}`}>
            <span className={twMerge('h-1.5 w-1.5 shrink-0 rounded-full', isDone(p.stage) ? 'bg-adm-blue-bright' : needsAttention(p.stage) ? 'bg-amber-300' : 'bg-adm-muted')} aria-hidden="true" />
            <span className="font-mono text-[11.5px]">{p.number}</span>
          </a>
        ) : (
          <span key={p.number} className="font-mono text-[11.5px] text-adm-text">
            {p.number}
          </span>
        ),
      )}
      {packages.length > shown.length && <span className="text-[11px] text-adm-muted">+{packages.length - shown.length} more</span>}
    </span>
  )
}
