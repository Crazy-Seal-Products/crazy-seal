'use client'

import React, { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowRight, Ban, Check, CircleCheck, CircleX, Clock3, Info, Loader2, Save, Send, ShieldQuestion, TicketPlus, TriangleAlert, Undo2, type LucideIcon } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import type { ProposalView } from '@/lib/agent/actions'
import type { WorkItem } from '@/lib/agent/live/work'
import { InfoTip } from '@/components/portal/admin/InfoTip'
import { BUTTON } from '@/components/portal/admin/styles'

/** Each card's icon and colour while it waits (globals.css, .adm-work). */
const TOOL_LOOK: Record<string, { icon: LucideIcon; tone: string }> = {
  file_ticket: { icon: TicketPlus, tone: 'orange' },
  send_quote: { icon: Send, tone: 'gold' },
  save_quote: { icon: Save, tone: 'gold' },
  // Money and orders: red, so they never look like an everyday card.
  refund_order: { icon: Undo2, tone: 'red' },
  cancel_order: { icon: CircleX, tone: 'red' },
}

/** Values longer than this sit in their own soft block (a ticket's details). */
const LONG = 90

/**
 * One of Crazy Curtis's confirm cards: what will happen, the choices the
 * person can change (a ticket's type and urgency), and the button that
 * actually does it. Nothing happens until that button is pressed; the server
 * checks the person's role again when it is. Styled as a work-board card
 * (globals.css, .adm-work): its colour says what it is while it waits, then
 * how it went.
 */
export function ProposalCard({
  card,
  onDecided,
  onFieldChange,
  extraBody,
  hold,
  warning,
}: {
  card: ProposalView
  /** The card after Confirm or Cancel, and the message to show (and, for Curtis Live, the work board item it changed). */
  onDecided: (card: ProposalView, message: string | null, work?: WorkItem | null) => void
  /** Live owns the selections so a voice confirmation uses the same choices as a button press. */
  onFieldChange?: (name: string, value: string) => void
  /** Sent with Confirm (a ticket takes the pictures and videos added after the card appeared). */
  extraBody?: () => Record<string, unknown>
  /** Why Confirm has to wait (a picture or video still uploading); null when it can go. */
  hold?: string | null
  /** Shown above the buttons without stopping them (an upload that failed won't be attached). */
  warning?: string | null
}) {
  const [edits, setEdits] = useState<Record<string, string>>({})
  const values = { ...Object.fromEntries(card.fields.map((f) => [f.name, f.value])), ...edits }
  const [busy, setBusy] = useState<'confirm' | 'cancel' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const waiting = card.status === 'proposed'
  // Past its time the card can't be confirmed (the server refuses it too); it flips by itself when it runs out.
  const [timedOut, setTimedOut] = useState(() => Date.parse(card.expiresAt) <= Date.now())
  useEffect(() => {
    if (!waiting) return
    const t = window.setTimeout(() => setTimedOut(true), Math.max(0, Date.parse(card.expiresAt) - Date.now()))
    return () => window.clearTimeout(t)
  }, [waiting, card.expiresAt])
  const expired = waiting && timedOut
  const open = waiting && !expired

  async function decide(decision: 'confirm' | 'cancel') {
    setBusy(decision)
    setError(null)
    try {
      const res = await fetch(`/api/admin/curtis/actions/${card.id}/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, edits: values, ...(decision === 'confirm' ? (extraBody?.() ?? {}) : {}) }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; card?: ProposalView | null; message?: string; error?: string; work?: WorkItem | null }
      if (data.card) onDecided(data.card, data.ok ? (data.message ?? null) : null, data.work ?? null)
      if (!data.ok) setError(data.error ?? 'That didn’t work. Try again.')
    } catch {
      setError('The connection dropped. Try again.')
    } finally {
      setBusy(null)
    }
  }

  const look = TOOL_LOOK[card.tool] ?? { icon: ShieldQuestion, tone: 'gold' }
  const state: { tone: string; kicker: string; icon: LucideIcon; spin?: boolean } =
    card.status === 'done'
      ? { tone: 'green', kicker: 'Done', icon: CircleCheck }
      : card.status === 'failed'
        ? { tone: 'red', kicker: 'Didn’t work', icon: TriangleAlert }
        : card.status === 'blocked'
          ? { tone: 'red', kicker: 'Stopped', icon: Ban }
          : card.status === 'cancelled'
            ? { tone: 'slate', kicker: 'Cancelled', icon: Ban }
            : card.status === 'running'
              ? { tone: look.tone, kicker: 'Working on it', icon: Loader2, spin: true }
              : expired || card.status === 'expired'
                ? { tone: 'slate', kicker: 'Expired', icon: Clock3 }
                : { tone: look.tone, kicker: 'Needs your OK', icon: look.icon }
  const Icon = state.icon

  const lines = [
    ...card.lines,
    // Decided: the choices as plain lines, as they were used.
    ...(open ? [] : card.fields.map((f) => ({ label: f.label, value: f.options.find((o) => o.key === f.value)?.label ?? f.value }))),
  ]

  return (
    <div data-tone={state.tone} className={twMerge('adm-work @container overflow-hidden rounded-2xl text-[13.5px]', open && 'adm-work-attn')} role="group" aria-label={card.title}>
      <div className="adm-work-head flex items-start gap-3 px-4 pb-3 pt-4">
        <span aria-hidden="true" className="adm-work-icon grid size-10 shrink-0 place-items-center rounded-xl">
          <Icon className={twMerge('size-5', state.spin && 'animate-spin')} strokeWidth={2.2} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="adm-work-kicker text-[11px] font-bold uppercase tracking-[0.08em]">{state.kicker}</p>
          <p className="mt-0.5 text-[16px] font-bold leading-snug text-adm-ink">{card.title}</p>
        </div>
        <InfoTip
          label="This card"
          size="sm"
          className="-mr-1 shrink-0"
          help={{
            what: 'Crazy Curtis never changes anything by himself. He shows you this card first.',
            points: [
              `Press “${card.confirmLabel}” to confirm. Cancel drops it.`,
              ...(onFieldChange ? ['You can also say “yes, file the ticket” after reviewing the card.'] : []),
              ...(card.fields.length ? ['You can change the choices on the card before you press the button.'] : []),
              'The card expires after 30 minutes. Ask Curtis again if it does.',
            ],
          }}
        />
      </div>

      <div className="grid gap-4 px-4 py-4">
        {lines.length > 0 && (
          <dl className="grid gap-3">
            {lines.map((l, i) => {
              const long = l.value.length > LONG || l.value.includes('\n')
              return (
                <div key={i} className={twMerge('grid gap-1', !long && '@[24rem]:grid-cols-[6.5rem_minmax(0,1fr)] @[24rem]:gap-3')}>
                  <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-adm-muted @[24rem]:pt-0.5">{l.label}</dt>
                  <dd
                    className={twMerge(
                      'whitespace-pre-wrap break-words',
                      long ? 'adm-work-well rounded-xl px-3.5 py-2.5 text-[13.5px] leading-relaxed text-adm-text' : 'text-[14px] font-semibold leading-snug text-adm-ink',
                    )}
                  >
                    {l.value}
                  </dd>
                </div>
              )
            })}
          </dl>
        )}

        {open &&
          card.fields.map((f) => (
            <fieldset key={f.name} className="grid gap-2" disabled={Boolean(busy)}>
              <legend className="mb-2 flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-adm-muted">
                {f.label}
                {f.confidence != null && (
                  <span className="rounded-full bg-adm-ink/[0.06] px-2 py-0.5 text-[10.5px] font-medium normal-case tracking-normal text-adm-muted">
                    Curtis is {Math.round(f.confidence * 100)}% sure
                  </span>
                )}
              </legend>
              <div className="flex flex-wrap gap-2">
                {f.options.map((o) => {
                  const on = values[f.name] === o.key
                  return (
                    <label
                      key={o.key}
                      data-on={on || undefined}
                      className="adm-choice inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full px-4 text-[13.5px] font-semibold transition has-[:disabled]:cursor-default"
                    >
                      {/* The radio is hidden; its label shows the keyboard focus. */}
                      <input
                        type="radio"
                        className="sr-only"
                        name={`${card.id}-${f.name}`}
                        value={o.key}
                        checked={on}
                        onChange={() => (onFieldChange ? onFieldChange(f.name, o.key) : setEdits((v) => ({ ...v, [f.name]: o.key })))}
                      />
                      {on && <Check aria-hidden="true" className="size-4" strokeWidth={3} />}
                      {o.label}
                    </label>
                  )
                })}
              </div>
              {f.help && <p className="text-[12px] text-adm-gold-text">{f.help}</p>}
            </fieldset>
          ))}

        {card.note && open && (
          <p className="flex items-start gap-2 text-[12.5px] leading-relaxed text-adm-muted">
            <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {card.note}
          </p>
        )}

        {open && (hold || warning) && (
          <p className={twMerge('flex items-center gap-2 rounded-lg px-3 py-2 text-[12.5px]', hold ? 'bg-adm-ink/[0.05] text-adm-muted' : 'bg-adm-gold/10 text-adm-gold-text')} role="status">
            {hold ? <Loader2 className="size-4 shrink-0 animate-spin" /> : <TriangleAlert className="size-4 shrink-0" />}
            {hold ?? warning}
          </p>
        )}
      </div>

      {open ? (
        <div className="adm-work-foot flex flex-wrap items-center gap-2 px-4 py-3">
          <button type="button" onClick={() => decide('confirm')} disabled={Boolean(busy) || Boolean(hold)} className={twMerge(BUTTON.gold, 'h-11 rounded-xl px-5 text-[14px] font-bold')}>
            {busy === 'confirm' ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" strokeWidth={2.6} />}
            {card.confirmLabel}
          </button>
          <button type="button" onClick={() => decide('cancel')} disabled={Boolean(busy)} className={twMerge(BUTTON.default, 'h-11 rounded-xl px-4 text-[13.5px]')}>
            {busy === 'cancel' && <Loader2 className="size-4 animate-spin" />}
            Cancel
          </button>
        </div>
      ) : (
        <div className="adm-work-foot flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
          <p className={twMerge('min-w-0 flex-1 text-[13px] font-medium', card.status === 'done' ? 'text-adm-green' : card.status === 'failed' || card.status === 'blocked' ? 'text-adm-red' : 'text-adm-muted')}>
            {card.status === 'done'
              ? (card.message ?? 'Done.')
              : card.status === 'failed'
                ? (card.message ?? 'That didn’t work.')
                : card.status === 'blocked'
                  ? (card.message ?? 'Stopped before it ran. Nothing was changed.')
                  : card.status === 'cancelled'
                    ? 'Cancelled. Nothing was changed.'
                    : card.status === 'running'
                      ? 'Working on it…'
                      : 'This card expired. Ask Curtis again.'}
          </p>
          {card.link && (
            <Link href={card.link.href} className={twMerge(BUTTON.default, 'h-9 rounded-lg px-3 text-[13px] font-semibold text-adm-blue-bright')}>
              {card.link.label} <ArrowRight aria-hidden="true" className="size-3.5" />
            </Link>
          )}
        </div>
      )}
      {error && <p className="border-t border-red-400/30 bg-red-500/10 px-4 py-2.5 text-[12.5px] text-adm-red">{error}</p>}
    </div>
  )
}
