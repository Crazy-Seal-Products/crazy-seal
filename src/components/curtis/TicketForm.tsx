'use client'

import React, { useId, useState, useTransition } from 'react'
import Link from 'next/link'
import { Bug, CircleCheck, Lightbulb, LifeBuoy, Loader2, MapPin } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { fileStaffTicket } from '@/lib/support/staff-actions'
import { STAFF_TICKET_TYPES, URGENCIES, type StaffTicketType, type Urgency } from '@/lib/support/staff-types'
import { InfoTip } from '@/components/portal/admin/InfoTip'
import { BUTTON, textareaCls } from '@/components/portal/admin/styles'
import { AttachmentTray } from './AttachmentTray'
import type { Attachments } from './useAttachments'
import { DictateButton, DictationNote, useDictation } from './useDictation'

/**
 * "Just file a ticket": the plain form. It needs nothing from the AI, so it
 * is what everyone gets when Crazy Curtis is switched off, down or over a
 * limit, and it's always one tap away when he isn't. The page, time and
 * browser are attached for the person.
 */

const ICONS: Record<StaffTicketType, React.ComponentType<{ className?: string }>> = { bug: Bug, staff_support: LifeBuoy, feature_request: Lightbulb }
const MAX = 6000

export function filedFrom(pageLabel: string) {
  return {
    path: window.location.pathname + window.location.search,
    label: pageLabel,
    userAgent: navigator.userAgent,
    viewport: `${window.innerWidth}×${window.innerHeight}`,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }
}

/** What has been typed and picked on the form, before it's filed. */
export interface TicketDraft {
  type: StaffTicketType | null
  urgency: Urgency | null
  details: string
}

export const EMPTY_DRAFT: TicketDraft = { type: null, urgency: null, details: '' }

export function TicketForm({
  attachments,
  pageLabel,
  notice,
  onFiled,
  className,
  initialDetails = '',
  draftStore,
}: {
  attachments: Attachments
  pageLabel: string
  /** What the person had already typed (to Curtis) when the form took over. */
  initialDetails?: string
  /** Why the form is showing instead of Curtis (off, over a limit…). */
  notice?: string | null
  onFiled?: (ticket: { id: string; number: number }) => void
  className?: string
  /** Keep the draft somewhere that outlives this form (the Support page's, held by the shell). */
  draftStore?: { draft: TicketDraft; setDraft: (update: (d: TicketDraft) => TicketDraft) => void }
}) {
  const local = useState<TicketDraft>({ ...EMPTY_DRAFT, details: initialDetails })
  const [draft, setDraft] = draftStore ? [draftStore.draft, draftStore.setDraft] : local
  const { type, urgency, details } = draft
  const setType = (t: StaffTicketType | null) => setDraft((d) => ({ ...d, type: t }))
  const setUrgency = (u: Urgency | null) => setDraft((d) => ({ ...d, urgency: u }))
  const setDetails = (text: string) => setDraft((d) => ({ ...d, details: text }))
  const [error, setError] = useState<string | null>(null)
  const [filed, setFiled] = useState<{ id: string; number: number } | null>(null)
  const [pending, start] = useTransition()
  const dictation = useDictation({ value: details, onChange: setDetails, max: MAX })
  const detailsId = useId()

  const submit = () => {
    if (pending) return
    dictation.cancel()
    if (!type) return setError('Pick what kind of ticket this is.')
    if (!urgency) return setError('Pick Urgent or Wishlist.')
    if (!details.trim()) return setError('Say what happened or what you need first.')
    if (attachments.uploading) return setError('Wait for the pictures and videos to finish uploading.')
    setError(null)
    // Only what was sent is taken off the tray afterwards: a picture added while it sends stays.
    const sent = attachments.handles
    start(async () => {
      const result = await fileStaffTicket({ type, urgency, details, from: filedFrom(pageLabel), attachments: sent }).catch(() => ({
        ok: false as const,
        error: 'The ticket didn’t send. Check your connection and try again.',
      }))
      if (!result.ok) return setError(result.error)
      setFiled({ id: result.id, number: result.number })
      setDraft(() => EMPTY_DRAFT)
      attachments.clearFiled(sent)
      onFiled?.({ id: result.id, number: result.number })
    })
  }

  if (filed) {
    return (
      <div className={twMerge('grid place-items-center gap-2 px-4 py-8 text-center', className)} role="status">
        <span className="grid h-12 w-12 place-items-center rounded-full bg-adm-green/15 text-adm-green">
          <CircleCheck className="h-6 w-6" />
        </span>
        <p className="text-[15px] font-semibold text-adm-ink">Ticket #{filed.number} is in</p>
        <p className="max-w-xs text-[12.5px] leading-relaxed text-adm-muted">You can follow it under My tickets. When a developer replies or it moves along, you’ll see a dot on Support.</p>
        <div className="mt-1 flex flex-wrap justify-center gap-2">
          <Link href={`/portal/admin/help/${filed.id}/`} className={BUTTON.default}>
            Open ticket #{filed.number}
          </Link>
          <button type="button" onClick={() => setFiled(null)} className={BUTTON.default}>
            File another
          </button>
        </div>
      </div>
    )
  }

  return (
    <form
      className={twMerge('grid gap-3', className)}
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      {notice && <p className="rounded-md bg-adm-gold/10 px-3 py-2 text-[12.5px] leading-relaxed text-adm-gold-text">{notice}</p>}

      <fieldset className="grid gap-1.5">
        <legend className="mb-1 flex items-center gap-1 text-[12px] font-semibold text-adm-ink">
          What kind of ticket?
          <InfoTip
            label="Ticket type"
            size="xs"
            help={{
              what: 'This helps the developers sort tickets.',
              points: STAFF_TICKET_TYPES.map((t) => `${t.label}: ${t.hint}`),
            }}
          />
        </legend>
        <div className="grid gap-1.5 sm:grid-cols-3">
          {STAFF_TICKET_TYPES.map((t) => {
            const Icon = ICONS[t.key]
            const on = type === t.key
            return (
              <label
                key={t.key}
                className={twMerge(
                  // The radio is hidden; its label shows the keyboard focus.
                  'flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 text-left transition has-[:focus-visible]:outline-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-adm-blue-bright',
                  on ? 'border-adm-blue-bright bg-adm-blue-bright/10 ring-1 ring-adm-blue-bright/40' : 'border-adm-line bg-adm-input hover:border-adm-blue-bright/50',
                )}
              >
                <input type="radio" name="ticket-type" value={t.key} checked={on} onChange={() => setType(t.key)} className="sr-only" />
                <Icon className={twMerge('mt-0.5 h-4 w-4 shrink-0', on ? 'text-adm-blue-bright' : 'text-adm-muted')} />
                <span className="min-w-0">
                  <span className="block text-[12.5px] font-semibold leading-snug text-adm-ink">{t.label}</span>
                  <span className="block text-[11.5px] leading-snug text-adm-muted">{t.hint}</span>
                </span>
              </label>
            )
          })}
        </div>
      </fieldset>

      <fieldset className="grid gap-1.5">
        <legend className="mb-1 flex items-center gap-1 text-[12px] font-semibold text-adm-ink">
          How soon?
          <InfoTip label="Urgency" size="xs" help={{ what: 'How soon this needs a fix.', points: URGENCIES.map((u) => `${u.label}: ${u.hint}`) }} />
        </legend>
        <div className="grid grid-cols-2 gap-1.5">
          {URGENCIES.map((u) => {
            const on = urgency === u.key
            return (
              <label
                key={u.key}
                className={twMerge(
                  'flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-[12.5px] font-semibold transition has-[:focus-visible]:outline-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-adm-blue-bright',
                  on
                    ? u.key === 'urgent'
                      ? 'border-red-400/70 bg-red-500/10 text-adm-red'
                      : 'border-adm-blue-bright bg-adm-blue-bright/10 text-adm-ink'
                    : 'border-adm-line bg-adm-input text-adm-text hover:border-adm-blue-bright/50',
                )}
              >
                <input type="radio" name="ticket-urgency" value={u.key} checked={on} onChange={() => setUrgency(u.key)} className="sr-only" />
                {u.label}
              </label>
            )
          })}
        </div>
      </fieldset>

      <div className="grid gap-1">
        <div className="flex items-end justify-between gap-2">
          <span className="flex items-center gap-1">
            <label htmlFor={detailsId} className="text-[12px] font-semibold text-adm-ink">
              What happened, or what do you need?
            </label>
            <InfoTip
              label="What happened"
              size="xs"
              help={{
                what: 'Say it in your own words, like you’d tell a coworker.',
                points: [
                  'For a problem: what you clicked, what you expected, and what happened instead.',
                  'For an idea: what you want to be able to do, and why it would help.',
                  'Tap the microphone to say it instead of typing. Your browser turns what you say into text here, and nothing is sent until you file the ticket.',
                ],
              }}
            />
          </span>
          <DictateButton dictation={dictation} className="h-9 w-9" />
        </div>
        <textarea
          id={detailsId}
          value={details}
          onChange={(e) => {
            // Typing takes over from dictation (it would write over what they type).
            if (dictation.listening) dictation.cancel()
            setDetails(e.target.value.slice(0, MAX))
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              submit()
            }
          }}
          rows={5}
          maxLength={MAX}
          placeholder="e.g. I clicked Send on a quote and nothing happened. I expected the customer to get an email."
          className={twMerge(textareaCls, 'min-h-[7rem] resize-y rounded-lg px-3 py-2.5 text-base leading-relaxed sm:text-[13.5px]')}
        />
        <DictationNote dictation={dictation} />
      </div>

      <AttachmentTray attachments={attachments} pageLabel={pageLabel} />

      <p className="flex min-w-0 items-center gap-1 text-[11.5px] text-adm-faint">
        <MapPin className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">Attached for you: {pageLabel}, the time, and your browser.</span>
      </p>

      {error && <p className="rounded-md bg-red-500/10 px-3 py-2 text-[12px] text-adm-red">{error}</p>}

      <div className="flex items-center justify-end gap-2 border-t border-adm-line pt-3">
        {attachments.uploading && <span className="mr-auto text-[11.5px] text-adm-muted">Uploading…</span>}
        <button type="submit" disabled={pending || attachments.uploading} className={BUTTON.gold}>
          {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          File ticket
        </button>
      </div>
    </form>
  )
}
