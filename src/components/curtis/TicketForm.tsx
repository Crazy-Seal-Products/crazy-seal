'use client'

import React, { useId, useState, useTransition } from 'react'
import Link from 'next/link'
import { Bug, CircleCheck, Lightbulb, LifeBuoy, Loader2, MapPin, TicketPlus } from 'lucide-react'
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
    if (dictation.working) return setError('Finish dictating first: tap ■, and your words will be written in.')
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
        <span className="grid size-14 place-items-center rounded-2xl bg-adm-green/15 text-adm-green ring-1 ring-inset ring-adm-green/30">
          <CircleCheck className="size-7" />
        </span>
        <p className="text-[17px] font-bold text-adm-ink">Ticket #{filed.number} is in</p>
        <p className="max-w-xs text-[13px] leading-relaxed text-adm-muted">You can follow it under My tickets. When a developer replies or it moves along, you’ll see a dot on Support.</p>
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
      // The choices take the ticket colour (globals.css, [data-tone]).
      data-tone="orange"
      className={twMerge('@container grid gap-4', className)}
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      {notice && <p className="rounded-md bg-adm-gold/10 px-3 py-2 text-[12.5px] leading-relaxed text-adm-gold-text">{notice}</p>}

      <fieldset className="grid gap-1.5">
        <legend className="mb-1.5 flex items-center gap-1 text-[13.5px] font-bold text-adm-ink">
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
        {/* Side by side only where each has room for its hint. */}
        <div className="grid gap-2 @[40rem]:grid-cols-3">
          {STAFF_TICKET_TYPES.map((t) => {
            const Icon = ICONS[t.key]
            const on = type === t.key
            return (
              <label
                key={t.key}
                className={twMerge(
                  // The radio is hidden; its label shows the keyboard focus.
                  'flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-left shadow-sm transition has-[:focus-visible]:outline-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[rgb(var(--tone))]',
                  on
                    ? 'border-[rgb(var(--tone)/0.75)] bg-[rgb(var(--tone)/0.1)] ring-1 ring-[rgb(var(--tone)/0.45)]'
                    : 'border-adm-line bg-adm-input hover:border-[rgb(var(--tone)/0.55)]',
                )}
              >
                <input type="radio" name="ticket-type" value={t.key} checked={on} onChange={() => setType(t.key)} className="sr-only" />
                <span
                  aria-hidden="true"
                  className={twMerge('grid size-8 shrink-0 place-items-center rounded-lg', on ? 'adm-work-icon' : 'bg-adm-ink/[0.06] text-adm-muted')}
                >
                  <Icon className="size-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[13.5px] font-bold leading-snug text-adm-ink">{t.label}</span>
                  <span className="mt-0.5 block text-[12px] leading-snug text-adm-muted">{t.hint}</span>
                </span>
              </label>
            )
          })}
        </div>
      </fieldset>

      <fieldset className="grid gap-1.5">
        <legend className="mb-1.5 flex items-center gap-1 text-[13.5px] font-bold text-adm-ink">
          How soon?
          <InfoTip label="Urgency" size="xs" help={{ what: 'How soon this needs a fix.', points: URGENCIES.map((u) => `${u.label}: ${u.hint}`) }} />
        </legend>
        <div className="grid grid-cols-2 gap-2">
          {URGENCIES.map((u) => {
            const on = urgency === u.key
            return (
              <label
                key={u.key}
                // Urgent fills red when picked; Wishlist the ticket colour (globals.css, .adm-choice).
                data-tone={u.key === 'urgent' ? 'red' : undefined}
                data-on={on || undefined}
                className="adm-choice flex h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3 text-[14px] font-bold transition"
              >
                <input type="radio" name="ticket-urgency" value={u.key} checked={on} onChange={() => setUrgency(u.key)} className="sr-only" />
                {on && <CircleCheck aria-hidden="true" className="size-4" />}
                {u.label}
              </label>
            )
          })}
        </div>
      </fieldset>

      <div className="grid gap-1">
        <div className="flex items-end justify-between gap-2">
          <span className="flex items-center gap-1">
            <label htmlFor={detailsId} className="text-[13.5px] font-bold text-adm-ink">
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
                  'Tap the microphone to say it instead of typing, and tap ■ when you’re done: your words are written in here. The recording is turned into text by our AI service and isn’t kept.',
                ],
              }}
            />
          </span>
          <DictateButton dictation={dictation} className="h-9 w-9" />
        </div>
        <textarea
          id={detailsId}
          value={details}
          onChange={(e) => setDetails(e.target.value.slice(0, MAX))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              submit()
            }
          }}
          rows={5}
          maxLength={MAX}
          placeholder="e.g. I clicked Send on a quote and nothing happened. I expected the customer to get an email."
          className={twMerge(textareaCls, 'min-h-[8rem] resize-y rounded-xl px-3.5 py-3 text-base leading-relaxed shadow-inner sm:text-[14px]')}
        />
        <DictationNote dictation={dictation} />
      </div>

      <AttachmentTray attachments={attachments} pageLabel={pageLabel} />

      <p className="flex min-w-0 items-center gap-1 text-[11.5px] text-adm-faint">
        <MapPin className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">Attached for you: {pageLabel}, the time, and your browser.</span>
      </p>

      {error && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-[12.5px] text-adm-red ring-1 ring-inset ring-red-400/30">{error}</p>}

      <div className="flex items-center justify-end gap-2 border-t border-adm-line pt-3.5">
        {attachments.uploading && <span className="mr-auto text-[12px] text-adm-muted">Uploading…</span>}
        <button type="submit" disabled={pending || attachments.uploading} className={twMerge(BUTTON.gold, 'h-11 rounded-xl px-5 text-[14px] font-bold')}>
          {pending ? <Loader2 className="size-4 animate-spin" /> : <TicketPlus className="size-4" />}
          File ticket
        </button>
      </div>
    </form>
  )
}
