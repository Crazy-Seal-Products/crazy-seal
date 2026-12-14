import { twMerge } from 'tailwind-merge'
import { CalendarClock, Mail, MessageSquareText, NotebookPen, PhoneCall, Users } from 'lucide-react'
import { LIVE_LOG_TYPES, type LiveRecordType } from '@/lib/agent/live/work'
import { LIVE_NAME } from '@/lib/agent/live/config'
import { notesFor, type StaffNote } from '@/lib/notes/staff-notes'
import { dateTime } from '@/lib/portal/admin/format'
import { Panel } from '@/components/portal/admin/ui'
import { BoxSection } from '@/components/portal/admin/PageBox'

const ICON: Record<StaffNote['kind'], typeof NotebookPen> = { call: PhoneCall, note: NotebookPen, email: Mail, text: MessageSquareText, visit: Users, meeting: Users }

/**
 * Staff notes on a record's own admin page (server component): the calls,
 * notes and follow-ups anyone logged about it, mostly by telling Curtis Live.
 * Shows nothing until there is one. Staff only: never in the contractor
 * portal or to customers.
 */
export async function StaffNotesPanel({
  type,
  id,
  className,
  section = false,
}: {
  type: Exclude<LiveRecordType, 'other'>
  id: string
  className?: string
  /** A part inside the page's one box (PageBox), not a box of its own. */
  section?: boolean
}) {
  const notes = await notesFor(type, id, 30)
  if (!notes.length) return null
  const help = {
    what: `Calls, notes and follow-ups staff logged about this, newest first. Most come from telling ${LIVE_NAME} (“log a call with…”).`,
    points: ['Only staff see these: never the customer or the contractor.', 'The person who logged the note can see its reminder in My follow-ups until they press Done.'],
  }
  const Frame = section ? BoxSection : Panel
  return (
    <Frame title="Staff notes" className={twMerge(section && 'border-t border-adm-line', className)} meta={`${notes.length} logged`} help={help} {...(section ? { flush: true } : {})}>
      <ul className="divide-y divide-adm-line-soft">
        {notes.map((n) => {
          const Icon = ICON[n.kind] ?? NotebookPen
          return (
            <li key={n.id} className={section ? 'px-4 py-2.5 @lg:px-6' : 'px-3 py-2.5'}>
              <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-adm-muted">
                <Icon className="h-3.5 w-3.5 text-adm-blue-bright" aria-hidden="true" />
                <span className="font-semibold text-adm-text">{LIVE_LOG_TYPES.find((t) => t.key === n.kind)?.label ?? 'Note'}</span>
                <span>
                  {n.authorName || n.authorEmail} · {dateTime(n.createdAt)}
                </span>
                {n.followUpOn && (
                  <span className={n.followUpDoneAt ? 'inline-flex items-center gap-1 text-adm-faint line-through' : 'inline-flex items-center gap-1 text-adm-gold-text'}>
                    <CalendarClock className="h-3 w-3" aria-hidden="true" /> follow up {n.followUpOn}
                  </span>
                )}
              </p>
              <p className="mt-1 whitespace-pre-wrap text-[13px] leading-relaxed text-adm-text">{n.body}</p>
              {n.files.length > 0 && (
                <p className="mt-1 flex flex-wrap gap-x-3 text-[12px]">
                  {n.files.map((f) => (
                    <a key={f.url} href={f.url} target="_blank" rel="noreferrer" className="text-adm-blue-bright hover:underline">
                      {f.kind === 'pdf' ? 'PDF' : 'Picture'}: {f.name}
                    </a>
                  ))}
                </p>
              )}
            </li>
          )
        })}
      </ul>
    </Frame>
  )
}
