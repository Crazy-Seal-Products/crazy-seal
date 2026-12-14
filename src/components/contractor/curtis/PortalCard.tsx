'use client'

import React, { useEffect, useState } from 'react'
import { CircleCheck, Clock3, Loader2, Send, X } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import type { ProposalView } from '@/lib/agent/actions'
import { portalButton, portalGhostButton } from '@/components/portal/portal-styles'
import { InfoTip } from '../InfoTip'
import { portalRequestsChanged } from './events'

/** Values longer than this sit in their own soft block (a request's details). */
const LONG = 90

/**
 * One of Curtis's confirm cards in the portal: what will be sent, the choices
 * they can change (a request's type and urgency), and the button that sends
 * it. Nothing happens until that button is pressed; the server checks the
 * account again when it is. A request takes the photos under the message box
 * when Send is pressed (`extraEdits`), so a photo added after the card showed
 * up still goes, and one taken out doesn't.
 */
export function PortalCard({
  card,
  onDecided,
  extraEdits,
  hold,
  warning,
}: {
  card: ProposalView
  onDecided: (card: ProposalView) => void
  /** Sent with Send (a request's photos: attachments, removedAttachments). */
  extraEdits?: () => Record<string, unknown>
  /** Why Send has to wait (a photo still uploading); null when it can go. */
  hold?: string | null
  /** Shown above the buttons without stopping them (a photo that failed won't go). */
  warning?: string | null
}) {
  const [edits, setEdits] = useState<Record<string, string>>({})
  const values = { ...Object.fromEntries(card.fields.map((f) => [f.name, f.value])), ...edits }
  const [busy, setBusy] = useState<'confirm' | 'cancel' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const waiting = card.status === 'proposed'
  const [timedOut, setTimedOut] = useState(() => Date.parse(card.expiresAt) <= Date.now())
  useEffect(() => {
    if (!waiting) return
    const t = window.setTimeout(() => setTimedOut(true), Math.max(0, Date.parse(card.expiresAt) - Date.now()))
    return () => window.clearTimeout(t)
  }, [waiting, card.expiresAt])
  const open = waiting && !timedOut

  async function decide(decision: 'confirm' | 'cancel') {
    setBusy(decision)
    setError(null)
    try {
      const res = await fetch(`/api/portal/curtis/actions/${card.id}/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, edits: { ...values, ...(decision === 'confirm' ? (extraEdits?.() ?? {}) : {}) } }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; card?: ProposalView | null; error?: string }
      if (data.card) onDecided(data.card)
      // A card that came back failed or expired says why itself; anything else is said here.
      if (!data.ok && (!data.card || data.card.status === 'proposed')) setError(data.error ?? 'That didn’t work. Try again.')
      // The Crazy Curtis page, if it's open, shows the new request or reply in its list at once.
      if (data.ok && decision === 'confirm') portalRequestsChanged()
    } catch {
      setError('The connection dropped. Try again.')
    } finally {
      setBusy(null)
    }
  }

  const outcome =
    card.status === 'done'
      ? { text: card.message ?? 'Done.', tone: 'text-emerald-300', icon: CircleCheck }
      : card.status === 'cancelled'
        ? { text: 'Cancelled. Nothing was sent.', tone: 'text-[var(--p-muted,#9DA3AB)]', icon: X }
        : card.status === 'failed' || card.status === 'blocked'
          ? { text: card.message ?? 'That didn’t work.', tone: 'text-red-300', icon: X }
          : card.status === 'expired' || (waiting && timedOut)
            ? { text: 'This card ran out of time. Ask Curtis again.', tone: 'text-[var(--p-muted,#9DA3AB)]', icon: Clock3 }
            : card.status === 'running'
              ? { text: 'Sending…', tone: 'text-[var(--p-muted,#9DA3AB)]', icon: Loader2 }
              : null

  return (
    <div role="group" aria-label={card.title} className={twMerge('overflow-hidden rounded-2xl ring-1 ring-inset', open ? 'bg-amber-300/10 ring-amber-300/50' : 'bg-white/[0.04] ring-white/10')}>
      <div className="flex items-start gap-3 px-4 pb-2 pt-3.5">
        <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-amber-300/20 text-amber-300">
          <Send className="h-4.5 w-4.5" />
        </span>
        <div className="min-w-0">
          <p className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-[0.08em] text-amber-300">
            {open ? 'Check it, then send' : 'Request'}
            {open && (
              <InfoTip
                label="Check it, then send"
                size="xs"
                className="-my-1.5"
                help={{
                  what: 'Curtis wrote this for you. Nothing has been sent yet.',
                  points: [
                    'Read it. If it’s right, press the green button and it goes to the Crazy Seal team.',
                    'Not right? Press Cancel, then tell Curtis what to change.',
                    'If the card shows choices (like Type or Urgency), you can tap a different one before you send.',
                    'Photos you added under the message box go with it.',
                    'The card stops working after a while. If that happens, just ask Curtis again.',
                  ],
                }}
              />
            )}
          </p>
          <p className="mt-0.5 text-[16px] font-bold leading-snug">{card.title}</p>
        </div>
      </div>
      <dl className="space-y-2 px-4 pb-3">
        {card.lines.map((l) => {
          const long = l.value.length > LONG || l.value.includes('\n')
          return (
            <div key={l.label}>
              <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--p-muted,#9DA3AB)]">{l.label}</dt>
              <dd className={twMerge('mt-0.5', long ? 'whitespace-pre-wrap rounded-xl bg-black/20 px-3 py-2 text-[14px] leading-relaxed' : 'text-[15px] font-semibold leading-snug')}>{l.value}</dd>
            </div>
          )
        })}
      </dl>
      {card.fields.length > 0 && (
        <div className="space-y-3 border-t border-white/10 px-4 py-3">
          {card.fields.map((f) => (
            <fieldset key={f.name} disabled={!open || busy !== null}>
              <legend className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--p-muted,#9DA3AB)]">{f.label}</legend>
              <div className="flex flex-wrap gap-1.5">
                {f.options.map((o) => {
                  const on = values[f.name] === o.key
                  return (
                    <button
                      key={o.key}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setEdits((e) => ({ ...e, [f.name]: o.key }))}
                      className={twMerge(
                        'h-10 rounded-full px-4 text-[13.5px] font-semibold ring-1 ring-inset transition disabled:cursor-default',
                        on ? 'bg-[var(--p-primary,#5BA411)] text-[var(--p-primary-ink,#fff)] ring-transparent' : 'bg-white/[0.04] ring-white/15 hover:bg-white/[0.08]',
                      )}
                    >
                      {o.label}
                    </button>
                  )
                })}
              </div>
              {f.help && <p className="mt-1.5 text-[12px] text-[var(--p-muted,#9DA3AB)]">{f.help}</p>}
            </fieldset>
          ))}
        </div>
      )}
      {card.note && open && <p className="border-t border-white/10 px-4 py-2.5 text-[12.5px] leading-relaxed text-[var(--p-muted,#9DA3AB)]">{card.note}</p>}
      {open && (hold || warning) && (
        <p role="status" className="mx-4 mb-2 rounded-lg bg-amber-300/10 px-3 py-2 text-[12.5px] text-amber-200">
          {hold ?? warning}
        </p>
      )}
      {error && (
        <p role="alert" className="mx-4 mb-2 rounded-lg bg-red-500/10 px-3 py-2 text-[12.5px] text-red-200">
          {error}
        </p>
      )}
      {open ? (
        <div className="flex flex-wrap gap-2 border-t border-white/10 px-4 py-3">
          <button type="button" onClick={() => void decide('confirm')} disabled={busy !== null || Boolean(hold)} className={twMerge(portalButton, 'h-11 flex-1')}>
            {busy === 'confirm' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            {card.confirmLabel}
          </button>
          <button type="button" onClick={() => void decide('cancel')} disabled={busy !== null} className={twMerge(portalGhostButton, 'h-11')}>
            {busy === 'cancel' && <Loader2 className="h-4 w-4 animate-spin" />}
            Cancel
          </button>
        </div>
      ) : (
        outcome && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-white/10 px-4 py-3">
            <p className={twMerge('flex min-w-0 flex-1 items-start gap-1.5 text-[13.5px] font-medium', outcome.tone)}>
              <outcome.icon className="mt-0.5 h-4 w-4 shrink-0" />
              {outcome.text}
            </p>
          </div>
        )
      )}
    </div>
  )
}
