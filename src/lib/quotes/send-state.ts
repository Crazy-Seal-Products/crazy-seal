// Where a sent quote stands, for the staff quote page and Your day. Plain module: safe in the browser.

import { isActive, isExpired, type QuoteEventRow, type QuoteRow, type QuoteStatus } from './types'

/** An open quote whose price lock ends within this many hours is "expiring soon". */
export const EXPIRING_SOON_HOURS = 24

export type SendStatus = 'not_sent' | 'sent' | 'opened' | 'expiring' | 'expired' | 'ordered' | 'closed'

export const SEND_STATUS_LABEL: Record<SendStatus, string> = {
  not_sent: 'Not sent yet',
  sent: 'Sent',
  opened: 'Opened',
  expiring: 'Expiring soon',
  expired: 'Price lock ended',
  ordered: 'Ordered',
  closed: 'Closed',
}

export const SEND_STATUS_TONE: Record<SendStatus, 'good' | 'warn' | 'bad' | 'neutral' | 'info' | 'gold'> = {
  not_sent: 'neutral',
  sent: 'info',
  opened: 'info',
  expiring: 'gold',
  expired: 'bad',
  ordered: 'good',
  closed: 'neutral',
}

export interface SentRecord {
  at: string
  to: string
  /** Whether it carried a pay link (unknown, so false, for sends before 2026-12). */
  payLink: boolean
  /** Why it went without one, when the send says. */
  noPayLink: string | null
  actor: string | null
}

export interface QuoteSendState {
  status: SendStatus
  lastSent: SentRecord | null
  sentCount: number
  /** When the buyer first opened their quote page (staff visits don't count). */
  openedAt: string | null
  expiringSoon: boolean
  expired: boolean
  orderedAt: string | null
  /** The order confirmation (warranty and tracking links), once it was emailed or queued. */
  confirmedAt: string | null
  /** False while it waits in the outbox to be tried again. */
  confirmationSent: boolean
}

/** A send in the history: the staff send, and the two kinds older code wrote ("Quote link emailed…", Email the link again). */
function sentRecord(e: Pick<QuoteEventRow, 'kind' | 'at' | 'summary' | 'data' | 'actor'>, fallbackTo: string): SentRecord | null {
  const data = (e.data ?? {}) as Record<string, unknown>
  if (e.kind === 'sent')
    return { at: e.at, to: typeof data.to === 'string' ? data.to : fallbackTo, payLink: data.pay_link === true, noPayLink: typeof data.no_pay_link === 'string' ? data.no_pay_link : null, actor: e.actor }
  if (e.kind === 'note' && /^Quote link emailed to /.test(e.summary)) return { at: e.at, to: e.summary.replace(/^Quote link emailed to /, ''), payLink: false, noPayLink: null, actor: e.actor }
  if (e.kind === 'reminder' && data.manual === true) return { at: e.at, to: fallbackTo, payLink: false, noPayLink: null, actor: e.actor }
  return null
}

export function quoteSendState(
  q: Pick<QuoteRow, 'status' | 'expires_at' | 'viewed_at' | 'ordered_at' | 'email'> & { status: QuoteStatus },
  events: Pick<QuoteEventRow, 'kind' | 'at' | 'summary' | 'data' | 'actor'>[],
  now = Date.now(),
): QuoteSendState {
  const sends = events.map((e) => sentRecord(e, q.email)).filter((x): x is SentRecord => Boolean(x)).sort((a, b) => b.at.localeCompare(a.at))
  const confirmation = events.filter((e) => e.kind === 'order_confirmation').sort((a, b) => b.at.localeCompare(a.at))[0]
  const active = isActive(q)
  const expired = active && isExpired(q, now)
  const expiringSoon = active && !expired && Date.parse(q.expires_at) - now <= EXPIRING_SOON_HOURS * 3_600_000
  const lastSent = sends[0] ?? null
  const status: SendStatus =
    q.status === 'ordered'
      ? 'ordered'
      : !active
        ? 'closed'
        : expired
          ? 'expired'
          : !lastSent
            ? 'not_sent'
            : expiringSoon
              ? 'expiring'
              : q.viewed_at
                ? 'opened'
                : 'sent'
  return {
    status,
    lastSent,
    sentCount: sends.length,
    openedAt: q.viewed_at ?? null,
    expiringSoon,
    expired,
    orderedAt: q.status === 'ordered' ? (q.ordered_at ?? null) : null,
    confirmedAt: confirmation?.at ?? null,
    confirmationSent: (confirmation?.data as { sent?: boolean } | null | undefined)?.sent !== false,
  }
}

/**
 * What an Edit save did, for the quote page it goes back to (?saved=): sent (with or without a pay
 * link); a new price (its old pay link closed, or none to close); new details (likewise); or staff
 * words only.
 */
export type EditSaved = 'sent' | 'sent_no_pay' | 'send_failed' | 'repriced_closed' | 'repriced' | 'saved' | 'details' | 'saved_kept' | 'unchanged'

export function editSaved(
  r: { changed: boolean; priceChanged: boolean; detailsChanged: boolean; payLinkClosed: boolean; sent: boolean | null; noPayLink?: string | null },
  send: boolean,
): EditSaved {
  if (send) return r.sent ? (r.noPayLink ? 'sent_no_pay' : 'sent') : 'send_failed'
  if (r.priceChanged) return r.payLinkClosed ? 'repriced_closed' : 'repriced'
  if (r.detailsChanged) return r.payLinkClosed ? 'saved' : 'details'
  return r.changed ? 'saved_kept' : 'unchanged'
}

/**
 * The note the quote page shows for an Edit save (?saved=), or null for anything else. `everSent`
 * names the button the page shows (Resend, or Send to customer); `noPayLink`: why the last send went
 * without a pay link.
 */
export function editSavedNote(
  saved: string | null | undefined,
  q: { email: string; revision: number; everSent: boolean; noPayLink?: string | null },
): { tone: 'good' | 'warn'; text: string } | null {
  const button = q.everSent ? 'Resend' : 'Send to customer'
  switch (saved) {
    case 'sent':
      return { tone: 'good', text: `Saved and sent to ${q.email}.` }
    case 'sent_no_pay':
      return { tone: 'warn', text: `Saved and sent to ${q.email}, but without a pay link${q.noPayLink ? `: ${q.noPayLink}` : '.'}` }
    case 'send_failed':
      return { tone: 'warn', text: `Saved, but the email didn’t send. Press ${button}.` }
    case 'repriced_closed':
      return { tone: 'warn', text: `Saved as a new price (revision ${q.revision}). Their old pay link no longer works: press ${button} to send them the new quote.` }
    case 'repriced':
      return { tone: 'warn', text: `Saved as a new price (revision ${q.revision}). Press ${button} so they have it.` }
    case 'saved':
      return { tone: 'warn', text: `Saved their details. Their old pay link no longer works: press ${button} to send them the quote again.` }
    case 'details':
      return { tone: 'good', text: `Saved their details.${q.everSent ? ' If their email changed, press Resend so the quote reaches them there.' : ''}` }
    case 'saved_kept':
      return { tone: 'good', text: 'Saved. Nothing they pay for changed, so any pay link they have still works.' }
    case 'unchanged':
      return { tone: 'good', text: 'Nothing changed.' }
    default:
      return null
  }
}
