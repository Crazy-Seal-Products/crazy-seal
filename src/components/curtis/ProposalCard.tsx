'use client'

import React, { useEffect, useState } from 'react'
import Link from 'next/link'
import { Ban, CircleCheck, Clock3, Loader2, ShieldQuestion, TriangleAlert } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import type { ProposalView } from '@/lib/agent/actions'
import type { WorkItem } from '@/lib/agent/live/work'
import { InfoTip } from '@/components/portal/admin/InfoTip'
import { BUTTON } from '@/components/portal/admin/styles'

/**
 * One of Crazy Curtis's confirm cards: what will happen, the choices the
 * person can change (a ticket's type and urgency), and the button that
 * actually does it. Nothing happens until that button is pressed; the server
 * checks the person's role again when it is.
 */
export function ProposalCard({
  card,
  onDecided,
  extraBody,
  hold,
  warning,
}: {
  card: ProposalView
  /** The card after Confirm or Cancel, and the message to show (and, for Curtis Live, the work board item it changed). */
  onDecided: (card: ProposalView, message: string | null, work?: WorkItem | null) => void
  /** Sent with Confirm (a ticket takes the pictures and videos added after the card appeared). */
  extraBody?: () => Record<string, unknown>
  /** Why Confirm has to wait (a picture or video still uploading); null when it can go. */
  hold?: string | null
  /** Shown above the buttons without stopping them (an upload that failed won't be attached). */
  warning?: string | null
}) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(card.fields.map((f) => [f.name, f.value])))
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

  const tone =
    card.status === 'done'
      ? 'border-adm-green/40 bg-adm-green/[0.06]'
      : card.status === 'failed'
        ? 'border-red-400/40 bg-red-500/[0.05]'
        : card.status === 'proposed' && !expired
          ? 'border-adm-gold/50 bg-adm-gold/[0.07]'
          : 'border-adm-line bg-adm-ink/[0.03]'

  return (
    <div className={twMerge('grid gap-2 rounded-xl border p-3 text-[13px]', tone)} role="group" aria-label={card.title}>
      <div className="flex items-start gap-2">
        {card.status === 'done' ? (
          <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-adm-green" />
        ) : card.status === 'failed' ? (
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-adm-red" />
        ) : card.status === 'cancelled' ? (
          <Ban className="mt-0.5 h-4 w-4 shrink-0 text-adm-muted" />
        ) : expired || card.status === 'expired' ? (
          <Clock3 className="mt-0.5 h-4 w-4 shrink-0 text-adm-muted" />
        ) : (
          <ShieldQuestion className="mt-0.5 h-4 w-4 shrink-0 text-adm-gold-text" />
        )}
        <p className="min-w-0 flex-1 font-semibold text-adm-ink">{card.title}</p>
        <InfoTip
          label="This card"
          size="xs"
          help={{
            what: 'Crazy Curtis never changes anything by himself. He shows you this card first.',
            points: [
              `Nothing happens until you press “${card.confirmLabel}”. Cancel drops it.`,
              ...(card.fields.length ? ['You can change the choices on the card before you press the button.'] : []),
              'The card expires after 30 minutes. Ask Curtis again if it does.',
            ],
          }}
        />
      </div>

      <dl className="grid gap-1">
        {[
          ...card.lines,
          // Decided: the choices as plain lines, as they were used.
          ...(waiting && !expired ? [] : card.fields.map((f) => ({ label: f.label, value: f.options.find((o) => o.key === f.value)?.label ?? f.value }))),
        ].map((l, i) => (
          <div key={i} className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
            <dt className="text-[11.5px] text-adm-muted">{l.label}</dt>
            <dd className="whitespace-pre-wrap break-words text-adm-text">{l.value}</dd>
          </div>
        ))}
      </dl>

      {waiting && !expired && card.fields.map((f) => (
        <fieldset key={f.name} className="grid gap-1" disabled={!waiting || expired || Boolean(busy)}>
          <legend className="mb-0.5 flex items-center gap-1 text-[11.5px] font-medium text-adm-muted">
            {f.label}
            {f.confidence != null && waiting && <span className="text-adm-faint">· Curtis is {Math.round(f.confidence * 100)}% sure</span>}
          </legend>
          <div className="flex flex-wrap gap-1">
            {f.options.map((o) => {
              const on = values[f.name] === o.key
              return (
                <label
                  key={o.key}
                  className={twMerge(
                    // The radio is hidden; its label shows the keyboard focus.
                    'cursor-pointer rounded-md border px-2 py-1 text-[12px] transition has-[:disabled]:cursor-default has-[:focus-visible]:outline-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-adm-blue-bright',
                    on ? 'border-adm-blue-bright bg-adm-blue-bright/15 font-semibold text-adm-ink' : 'border-adm-line bg-adm-input text-adm-text hover:border-adm-blue-bright/50',
                  )}
                >
                  <input type="radio" className="sr-only" name={`${card.id}-${f.name}`} value={o.key} checked={on} onChange={() => setValues((v) => ({ ...v, [f.name]: o.key }))} />
                  {o.label}
                </label>
              )
            })}
          </div>
          {f.help && waiting && <p className="text-[11.5px] text-adm-gold-text">{f.help}</p>}
        </fieldset>
      ))}

      {card.note && waiting && !expired && <p className="text-[11.5px] leading-relaxed text-adm-muted">{card.note}</p>}

      {waiting && !expired && (hold || warning) && (
        <p className={twMerge('flex items-center gap-1.5 text-[12px]', hold ? 'text-adm-muted' : 'text-adm-gold-text')} role="status">
          {hold && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />}
          {hold ?? warning}
        </p>
      )}

      {waiting && !expired ? (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <button type="button" onClick={() => decide('confirm')} disabled={Boolean(busy) || Boolean(hold)} className={BUTTON.gold}>
            {busy === 'confirm' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {card.confirmLabel}
          </button>
          <button type="button" onClick={() => decide('cancel')} disabled={Boolean(busy)} className={BUTTON.default}>
            {busy === 'cancel' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Cancel
          </button>
        </div>
      ) : (
        <p className={twMerge('text-[12px]', card.status === 'done' ? 'text-adm-green' : card.status === 'failed' ? 'text-adm-red' : 'text-adm-muted')}>
          {card.status === 'done'
            ? card.message ?? 'Done.'
            : card.status === 'failed'
              ? card.message ?? 'That didn’t work.'
              : card.status === 'cancelled'
                ? 'Cancelled. Nothing was changed.'
                : card.status === 'running'
                  ? 'Working on it…'
                  : 'This card expired. Ask Curtis again.'}
          {card.link && (
            <>
              {' '}
              <Link href={card.link.href} className="font-semibold text-adm-blue-bright hover:underline">
                {card.link.label}
              </Link>
            </>
          )}
        </p>
      )}
      {error && <p className="text-[12px] text-adm-red">{error}</p>}
    </div>
  )
}
