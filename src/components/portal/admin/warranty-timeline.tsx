import React from 'react'
import { Ban, CircleCheck, CornerDownLeft, FileInput, Mail, MailQuestion, MessageSquareText, RotateCcw, Send, Undo2, type LucideIcon } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { dateTime } from '@/lib/portal/admin/format'
import { EMAIL_TOPIC_LABEL, type ReviewEvent, type SentEmail } from '@/lib/warranty/review'
import { infoItem, isInfoItem, isReviewStatus, readNotApproved, REVIEW_STATUS_LABEL } from '@/lib/warranty/review-shared'

/**
 * A registration's timeline in the admin, newest first: when it came in, each email sent (and
 * whether it went), who approved it or asked for more and what for, what the customer added, undone
 * approvals, re-sent certificates, Doesn't qualify (and put back), and staff's internal notes. Built from warranty_review_events
 * (migration 060) and the outbox's own record of each email.
 */

interface EmailLine {
  label: string
  to: string
  status: string | null
  at: string | null
  error: string | null
}

interface Entry {
  key: string
  at: string
  icon: LucideIcon
  tone: 'good' | 'warn' | 'info' | 'note' | 'bad'
  title: string
  who: string | null
  lines: string[]
  note: { label: string; text: string } | null
  emails: EmailLine[]
}

const STATUS_WORD: Record<string, string> = { pending: 'Waiting to send', sending: 'Sending', sent: 'Sent', dead: 'Failed', dismissed: 'Taken back' }
const TONE_RING: Record<Entry['tone'], string> = {
  good: 'bg-adm-blue-bright/15 text-adm-blue-bright',
  warn: 'bg-amber-400/15 text-adm-warn',
  info: 'bg-adm-ink/[0.07] text-adm-soft',
  note: 'bg-adm-gold/15 text-adm-gold-text',
  bad: 'bg-red-500/10 text-adm-red',
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const SOURCE: Record<string, string> = { website: 'the website', portal: 'the contractor portal', web: 'the website', pro_hub: 'the Pro Hub' }

function emailLabel(topic: string): string {
  return EMAIL_TOPIC_LABEL[topic] ?? topic.replace(/^warranty\./, '').replace(/_/g, ' ')
}

export function buildTimeline(input: {
  createdAt: string
  source: string | null
  gfEntryId: number | null
  customerName: string
  events: ReviewEvent[]
  emails: SentEmail[]
}): Entry[] {
  const byId = new Map(input.emails.map((e) => [e.id, e]))
  const used = new Set<string>()
  const emailsFor = (ev: ReviewEvent): EmailLine[] => {
    const ids = Array.isArray(ev.detail?.outbox_ids) ? (ev.detail!.outbox_ids as unknown[]).filter((v): v is string => typeof v === 'string') : []
    const live = ids.map((id) => byId.get(id)).filter((e): e is SentEmail => Boolean(e))
    live.forEach((e) => used.add(e.id))
    if (live.length) return live.map((e) => ({ label: emailLabel(e.topic), to: e.to, status: e.status, at: e.sentAt ?? e.at, error: e.status === 'dead' ? e.error : null }))
    // The outbox forgets sent emails after 30 days: what the step queued, as it recorded it.
    const kept = Array.isArray(ev.detail?.emails) ? (ev.detail!.emails as { topic?: string; to?: string }[]) : []
    return kept.map((e) => ({ label: emailLabel(String(e.topic ?? '')), to: String(e.to ?? ''), status: null, at: null, error: null }))
  }
  const who = (ev: ReviewEvent) => ev.actor_name || ev.actor_email || (ev.actor_type === 'customer' ? 'The customer' : null)

  const entries: Entry[] = input.events.map((ev) => {
    const base = { key: ev.id, at: ev.created_at, who: who(ev), lines: [] as string[], note: null as Entry['note'], emails: emailsFor(ev) }
    const d = ev.detail ?? {}
    switch (ev.kind) {
      case 'submitted':
        return { ...base, icon: FileInput, tone: 'info', title: `Registered through ${SOURCE[String(d.source)] ?? 'the website'}`, who: ev.actor_name || ev.actor_email || input.customerName }
      case 'approved':
        return { ...base, icon: CircleCheck, tone: 'good', title: 'Approved', lines: d.before_review ? ['It came in before the review began: its certificate went out then, so nothing was emailed.'] : [] }
      case 'info_requested': {
        const items = Array.isArray(d.items) ? (d.items as unknown[]).filter(isInfoItem).map((k) => infoItem(k).label) : []
        return { ...base, icon: MailQuestion, tone: 'warn', title: 'Asked for more', lines: items.length ? [`Asked for: ${items.join(', ')}`] : [], note: ev.note ? { label: 'Note to the customer', text: ev.note } : null }
      }
      case 'request_resent':
        return { ...base, icon: RotateCcw, tone: 'warn', title: 'Sent the request for more again' }
      case 'resubmitted': {
        const added = (d.added ?? {}) as { before?: unknown[]; after?: unknown[]; more?: unknown[] }
        const counts = [
          added.before?.length ? plural(added.before.length, 'before photo') : null,
          added.after?.length ? plural(added.after.length, 'after photo') : null,
          added.more?.length ? plural(added.more.length, 'more photo') : null,
        ].filter(Boolean) as string[]
        const order = d.order_number as { from?: string | null; to?: string } | undefined
        return {
          ...base,
          icon: CornerDownLeft,
          tone: 'good',
          title: 'Customer sent more: back for review',
          lines: [counts.length ? `Added ${counts.join(', ')}` : null, order?.to ? `Order number ${order.from ? `changed from ${order.from} to` : 'given as'} ${order.to}` : null].filter(Boolean) as string[],
          note: ev.note ? { label: 'Their note', text: ev.note } : null,
        }
      }
      case 'approval_undone':
        return { ...base, icon: Undo2, tone: 'bad', title: 'Approval undone', lines: [d.before_review ? 'Back in To review. Nobody was emailed.' : 'The certificate email was taken back before it went.'] }
      case 'certificate_resent':
        return { ...base, icon: Send, tone: 'info', title: 'Certificate sent again' }
      case 'not_approved': {
        const why = readNotApproved({ reason: d.reason })
        return {
          ...base,
          icon: Ban,
          tone: 'bad',
          title: 'Doesn’t qualify',
          lines: [why?.label ? `Reason: ${why.label}` : null, 'No email went to the customer.'].filter(Boolean) as string[],
          note: ev.note ? { label: 'Why (saved as a staff note)', text: ev.note } : null,
        }
      }
      case 'reopened':
        // 060 put an old Flagged with no reason saved back in To review: nobody marked it Doesn't qualify.
        if (d.migrated)
          return { ...base, icon: RotateCcw, tone: 'info', title: 'Put back in To review', lines: ['It was Flagged in the old admin with no reason saved, so it went back to To review when the review began.'] }
        return { ...base, icon: RotateCcw, tone: 'info', title: `Put back in ${isReviewStatus(d.back_to) ? REVIEW_STATUS_LABEL[d.back_to] : 'the review queue'}`, lines: ['Doesn’t qualify was taken back.'] }
      case 'note':
        return { ...base, icon: MessageSquareText, tone: 'note', title: 'Internal note', note: ev.note ? { label: '', text: ev.note } : null }
      default:
        return { ...base, icon: MessageSquareText, tone: 'info', title: ev.kind.replace(/_/g, ' ') }
    }
  })

  if (!input.events.some((e) => e.kind === 'submitted')) {
    entries.push({
      key: 'registered',
      at: input.createdAt,
      icon: FileInput,
      tone: 'info',
      title: input.gfEntryId ? 'Registered (imported from the old website)' : `Registered${input.source && SOURCE[input.source] ? ` through ${SOURCE[input.source]}` : ''}`,
      who: input.customerName,
      lines: [],
      note: null,
      emails: [],
    })
  }
  // Emails no step accounts for (sent before the review began, or a certificate link the customer asked for).
  for (const e of input.emails) {
    if (used.has(e.id)) continue
    entries.push({
      key: e.id,
      at: e.at,
      icon: Mail,
      tone: 'info',
      title: emailLabel(e.topic),
      who: null,
      lines: [],
      note: null,
      emails: [{ label: e.subject || emailLabel(e.topic), to: e.to, status: e.status, at: e.sentAt ?? e.at, error: e.status === 'dead' ? e.error : null }],
    })
  }
  return entries.sort((a, b) => b.at.localeCompare(a.at))
}

export function Timeline({ entries }: { entries: Entry[] }) {
  if (!entries.length) return <p className="px-3 py-4 text-center text-[12.5px] text-adm-muted">Nothing yet.</p>
  return (
    <ol className="px-3 py-2.5">
      {entries.map((e, i) => {
        const Icon = e.icon
        return (
          <li key={e.key} className="relative flex gap-2.5 pb-3 last:pb-0">
            {i < entries.length - 1 && <span aria-hidden="true" className="absolute left-[13px] top-7 bottom-0 w-px bg-adm-line" />}
            <span className={twMerge('relative grid h-[27px] w-[27px] shrink-0 place-items-center rounded-full', TONE_RING[e.tone])}>
              <Icon className="h-3.5 w-3.5" />
            </span>
            <div className="min-w-0 flex-1 pt-0.5">
              <p className="text-[12.5px] font-semibold leading-snug text-adm-ink">{e.title}</p>
              <p className="text-[11px] text-adm-muted">
                {dateTime(e.at)}
                {e.who ? ` · ${e.who}` : ''}
              </p>
              {e.lines.map((l) => (
                <p key={l} className="mt-0.5 text-[12px] leading-snug text-adm-text">
                  {l}
                </p>
              ))}
              {e.note && (
                <p className="mt-1 whitespace-pre-line rounded-md bg-adm-ink/[0.04] px-2 py-1.5 text-[12px] leading-snug text-adm-text">
                  {e.note.label && <span className="block text-[10.5px] font-semibold uppercase tracking-[0.06em] text-adm-muted">{e.note.label}</span>}
                  {e.note.text}
                </p>
              )}
              {e.emails.length > 0 && (
                <ul className="mt-1 space-y-0.5">
                  {e.emails.map((m, n) => (
                    <li key={`${m.to}-${n}`} className="flex flex-wrap items-center gap-x-1.5 text-[11.5px] leading-snug text-adm-muted">
                      <Mail className="h-3 w-3 shrink-0" />
                      <span className="text-adm-text">{m.label}</span>
                      <span className="min-w-0 truncate">to {m.to}</span>
                      {m.status && (
                        <span className={twMerge('rounded px-1 text-[10px] font-semibold', m.status === 'sent' ? 'bg-adm-blue-bright/12 text-adm-blue-bright' : m.status === 'dead' ? 'bg-red-500/10 text-adm-red' : 'bg-adm-ink/[0.06] text-adm-soft')}>
                          {STATUS_WORD[m.status] ?? m.status}
                        </span>
                      )}
                      {m.error && <span className="w-full text-adm-red">{m.error.slice(0, 160)}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </li>
        )
      })}
    </ol>
  )
}
