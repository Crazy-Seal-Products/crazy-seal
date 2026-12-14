import type { Metadata } from 'next'
import Link from 'next/link'
import { CalendarClock } from 'lucide-react'
import { getAdminSections, requirePortalAdmin } from '@/lib/portal/admin/auth'
import { countOpenFollowUps, myRecentNotes, openFollowUps, recordHref, type StaffNote } from '@/lib/notes/staff-notes'
import { dateShort, dayKey, dayLabel, followUpLabel, num } from '@/lib/portal/admin/format'
import { pageNum, type SearchParams } from '@/lib/portal/admin/params'
import { FollowUpDone } from '@/components/curtis/live/FollowUpDone'
import { Empty, PageHeader, Pagination, Panel } from '@/components/portal/admin/ui'
import { BUTTON } from '@/components/portal/admin/styles'

export const metadata: Metadata = { title: 'My follow-ups' }
const PAGE_SIZE = 30

export default async function FollowUpsPage({ searchParams }: { searchParams: SearchParams }) {
  const admin = await requirePortalAdmin('today')
  const [params, total, recent, sections] = await Promise.all([
    searchParams, countOpenFollowUps(admin.email), myRecentNotes(admin.email, 10), getAdminSections(),
  ])
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const page = Math.min(pageNum(params.page), pages)
  const open = total ? await openFollowUps(admin.email, PAGE_SIZE, (page - 1) * PAGE_SIZE) : []
  const today = dayKey(new Date())

  function noteRow(note: StaffNote, showDue: boolean) {
    const href = recordHref(note.recordType, note.recordId, sections)
    const due = showDue && note.followUpOn
    const overdue = due && due < today
    return (
      <li key={note.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
        {due ? (
          <span className={`inline-flex w-36 shrink-0 items-center gap-1.5 text-sm font-semibold ${overdue ? 'text-adm-red' : 'text-adm-gold-text'}`}>
            <CalendarClock className="size-4" aria-hidden="true" />
            {overdue ? `Overdue · ${dayLabel(due)}` : followUpLabel(due, today)}
          </span>
        ) : (
          <span className="w-36 shrink-0 text-sm text-adm-muted">{dateShort(note.createdAt)}</span>
        )}
        <div className="min-w-0 flex-1 basis-56 text-sm [overflow-wrap:anywhere]">
          <p className="font-semibold">
            {href ? <Link href={href} className="text-adm-blue-bright hover:underline">{note.recordLabel}</Link> : note.recordLabel || 'Note'}
          </p>
          <p className="whitespace-pre-wrap text-adm-muted">{note.body}</p>
        </div>
        {showDue && <FollowUpDone id={note.id} />}
      </li>
    )
  }

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="My follow-ups" big actions={<Link className={BUTTON.default} href="/portal/admin/today/log/">Log a call</Link>} />
      {total === 0 ? (
        <Empty>No open follow-ups. Add a follow-up date when you log a call.</Empty>
      ) : (
        <Panel title="Open follow-ups" big tone="dealers" meta={`${num(total)} open`} help="Overdue and today first. Press Done after you follow up.">
          <ul className="divide-y divide-adm-line-soft">{open.map((note) => noteRow(note, true))}</ul>
          {pages > 1 && <Pagination page={page} pages={pages} total={total} base="/portal/admin/today/follow-ups/" params={{}} noun="follow-ups" />}
        </Panel>
      )}
      {recent.length > 0 && (
        <Panel title="Your recent notes" big tone="info" className="mt-4" help="Your most recent calls and notes, including completed follow-ups.">
          <ul className="divide-y divide-adm-line-soft">{recent.map((note) => noteRow(note, false))}</ul>
        </Panel>
      )}
    </div>
  )
}
