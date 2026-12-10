'use client'

import React from 'react'
import Link from 'next/link'
import { Check, Circle, Clock, ExternalLink, Lock, PenLine } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { dateTime } from '@/lib/portal/admin/format'
import { resendQuoteLink } from '@/lib/quotes/admin-actions'
import { sendStaffQuote } from '@/lib/quotes/staff-edit'
import { SEND_STATUS_LABEL, SEND_STATUS_TONE, type QuoteSendState } from '@/lib/quotes/send-state'
import { ActionButton } from '@/components/portal/admin/controls'
import { BUTTON } from '@/components/portal/admin/styles'
import { Badge, InfoTip, Panel } from '@/components/portal/admin/ui'
import { OfferCountdown } from '../OfferCountdown'
import { CopyButton } from './CopyButton'

/**
 * The top of a quote's page for staff (Admin > Quotes > a quote): where it
 * stands with the customer. Saved, sent (when, to whom, with or without a
 * pay link), opened (their quote page; email opens can't be seen), and paid;
 * the price lock and when it ends; and what to do next: Send or Resend, Copy
 * link (to text it), Copy pay link, and Edit until it's paid.
 */
export function QuoteSendPanel({
  id,
  createdAt,
  expiresAt,
  now,
  state,
  link,
  payUrl,
  order,
  canEdit,
  active,
  justSaved,
  portal = false,
  demo = false,
}: {
  id: string
  createdAt: string
  expiresAt: string
  now: number
  state: QuoteSendState
  /** The buyer's quote page. */
  link: string
  /** The current revision's pay link, when there is one. */
  payUrl: string | null
  order: { name: string; href: string | null } | null
  canEdit: boolean
  active: boolean
  /** A note from the builder after saving (?saved= / ?created=). */
  justSaved: { tone: 'good' | 'warn'; text: string } | null
  /** A contractor's own portal quote: emailed as it always was (they order it in their portal). */
  portal?: boolean
  /** The developer preview: the buttons do nothing. */
  demo?: boolean
}) {
  const stub = async () => ({ ok: true as const, message: 'Preview: nothing was sent.' })
  const send = demo ? stub : sendStaffQuote.bind(null, id, {})
  const repriceAndSend = demo ? stub : sendStaffQuote.bind(null, id, { reprice: true })
  const emailAgain = demo ? stub : resendQuoteLink.bind(null, id)
  const sent = state.lastSent
  const stages: { key: string; label: string; done: boolean; when: string | null; detail: React.ReactNode }[] = [
    { key: 'saved', label: 'Saved', done: true, when: dateTime(createdAt), detail: 'Quote made' },
    {
      key: 'sent',
      label: 'Sent',
      done: Boolean(sent),
      when: sent ? dateTime(sent.at) : null,
      detail: sent ? (
        <>
          to <span className="[overflow-wrap:anywhere]">{sent.to}</span>
          {sent.payLink ? ', with a pay link' : ''}
          {state.sentCount > 1 ? ` (${state.sentCount} times)` : ''}
        </>
      ) : (
        'Not emailed yet'
      ),
    },
    { key: 'opened', label: 'Opened', done: Boolean(state.openedAt), when: state.openedAt ? dateTime(state.openedAt) : null, detail: state.openedAt ? 'Their quote page' : 'Not yet' },
    {
      key: 'paid',
      label: 'Ordered',
      done: Boolean(state.orderedAt),
      when: state.orderedAt ? dateTime(state.orderedAt) : null,
      detail: order ? order.href ? <Link href={order.href} className="font-semibold text-adm-blue-bright hover:underline">{order.name}</Link> : order.name : 'Waiting for payment',
    },
  ]

  return (
    <Panel
      title="With the customer"
      tone="sales"
      meta={sent ? `last sent ${dateTime(sent.at)}` : 'not sent yet'}
      actions={<Badge tone={SEND_STATUS_TONE[state.status]}>{SEND_STATUS_LABEL[state.status]}</Badge>}
      help={{
        what: 'Where this quote stands with the customer, and what you can do next.',
        points: [
          'Sent: when we emailed them the quote, its price lock and (when it has one) a Pay now link.',
          'Opened: when they first opened their quote page. We can’t see when they open the email itself.',
          'Ordered: they paid, and the order is in Orders. They get an order confirmation with the warranty and tracking links.',
          '“Expiring soon” means the price lock ends within a day. Once it ends, Reprice before you send it again.',
          'Copy link copies their quote page so you can text it. Copy pay link goes straight to checkout.',
        ],
      }}
    >
      <div className="grid gap-3 p-3">
        {justSaved && (
          <p role="status" className={twMerge('rounded-md px-3 py-2 text-[12.5px] ring-1', justSaved.tone === 'warn' ? 'bg-amber-400/10 text-adm-warn ring-amber-400/30' : 'bg-accent/10 text-adm-ink ring-accent/30')}>
            {justSaved.text}
          </p>
        )}
        <ol className="grid grid-cols-2 gap-2 md:grid-cols-4">
          {stages.map((s) => (
            <li key={s.key} className={twMerge('rounded-lg border px-2.5 py-2', s.done ? 'border-accent/40 bg-accent/[0.06]' : 'border-adm-line bg-adm-ink/[0.02]')}>
              <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.12em] text-adm-muted">
                {s.done ? <Check className="h-3.5 w-3.5 text-adm-green" strokeWidth={3} /> : <Circle className="h-3 w-3 text-adm-faint" />}
                {s.label}
              </p>
              <p className="mt-1 text-[12.5px] font-semibold text-adm-ink">{s.when ?? '—'}</p>
              <p className="text-[11.5px] leading-snug text-adm-muted">{s.detail}</p>
            </li>
          ))}
        </ol>

        {active && (
          <p
            className={twMerge(
              'flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg px-3 py-2 text-[12.5px] ring-1',
              state.expired ? 'bg-red-500/10 text-adm-red ring-red-400/30' : state.expiringSoon ? 'bg-adm-gold/15 text-adm-gold-text ring-adm-gold/40' : 'bg-adm-ink/[0.03] text-adm-text ring-adm-line',
            )}
          >
            {state.expired ? <Clock className="h-4 w-4 shrink-0" /> : <Lock className="h-4 w-4 shrink-0" />}
            {state.expired ? (
              <span>The price lock ended {dateTime(expiresAt)}. Use Reprice and send to give them today’s price with a new lock.</span>
            ) : (
              <>
                <span>
                  Price locked until <strong>{dateTime(expiresAt)}</strong>
                </span>
                <OfferCountdown expiresAt={expiresAt} serverNow={now} prefix="·" endedText="· ended" className="tabular-nums opacity-80" />
              </>
            )}
          </p>
        )}
        {state.confirmedAt && (
          <p className="flex items-center gap-2 text-[12px] text-adm-muted">
            {state.confirmationSent ? <Check className="h-3.5 w-3.5 text-adm-green" /> : <Clock className="h-3.5 w-3.5 text-adm-warn" />}
            {state.confirmationSent
              ? `Order confirmation emailed ${dateTime(state.confirmedAt)}, with the tracking and warranty links.`
              : `Order confirmation queued ${dateTime(state.confirmedAt)}: the email didn’t go yet and is tried again by itself.`}
          </p>
        )}

        <div className="flex flex-wrap items-start gap-2">
          {active && portal && <ActionButton action={emailAgain}>Email the link again</ActionButton>}
          {active && !portal && state.expired && (
            <ActionButton action={repriceAndSend} tone="gold" confirm="Price it again at today’s prices (a new 72-hour lock) and email it to the customer?">
              Reprice and send
            </ActionButton>
          )}
          {active && !portal && !state.expired && (
            <ActionButton
              action={send}
              tone={sent ? 'default' : 'gold'}
              confirm={sent ? 'Email the quote to the customer again? If its pay link was closed by a change, a new one goes with it.' : undefined}
            >
              {sent ? 'Resend' : 'Send to customer'}
            </ActionButton>
          )}
          <CopyButton text={link} label="Copy link" className={BUTTON.default} />
          {payUrl && <CopyButton text={payUrl} label="Copy pay link" className={BUTTON.default} />}
          {payUrl && (
            <a href={payUrl} target="_blank" rel="noopener noreferrer" className={BUTTON.default}>
              <ExternalLink className="h-3.5 w-3.5" /> Pay link
            </a>
          )}
          {canEdit && (
            <Link href={`/portal/admin/quotes/${id}/edit/`} className={BUTTON.default}>
              <PenLine className="h-3.5 w-3.5" /> Edit
            </Link>
          )}
          <InfoTip
            label="these buttons"
            className="self-center"
            help={{
              what: 'What each button does.',
              points: [
                'Send / Resend: emails the quote, its price lock and a Pay now link. If an edit or a reprice closed their old pay link, a new one is made.',
                'Reprice and send: once the price lock has ended, prices it again at today’s prices (a new 72-hour lock) and emails it.',
                'Copy link: their quote page, with the price lock and a Pay button. Paste it in a text message.',
                'Copy pay link / Pay link: the Shopify checkout itself.',
                'Edit: change their details, the roof, the ship-to address, notes or a staff price, until they pay. Their old pay link stops working.',
              ],
            }}
          />
        </div>
      </div>
    </Panel>
  )
}
