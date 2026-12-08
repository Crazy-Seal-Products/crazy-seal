import type { Metadata } from 'next'
import Link from 'next/link'
import { getAdminSections, requirePortalAdmin } from '@/lib/portal/admin/auth'
import { ago, num } from '@/lib/portal/admin/format'
import { pick, type SearchParams } from '@/lib/portal/admin/params'
import { curtisStatus } from '@/lib/agent/limits'
import { listMyTickets, MY_FILTERS, myTicketHref } from '@/lib/support/staff'
import { MASCOT_NAME } from '@/components/onboarding/mascot'
import { CellLink, Empty, InfoTip, PageHeader, Panel, Segmented, Stat, StatGrid } from '@/components/portal/admin/ui'
import { StatusBadge, TypeBadge, UrgencyBadge } from '@/components/curtis/badges'
import { AskCurtisCard, SupportPageForm } from '@/components/curtis/SupportPageForm'

export const metadata: Metadata = { title: 'Support' }

const BASE = '/portal/admin/help/'

/**
 * Support, for every staff role: ask Crazy Curtis, file a ticket with the
 * plain form, and follow the tickets you filed. Each person sees only their
 * own; developers have the whole Support inbox too.
 */
export default async function SupportPage({ searchParams }: { searchParams: SearchParams }) {
  const admin = await requirePortalAdmin('help')
  const sp = await searchParams
  const filter = pick(sp.show, MY_FILTERS, 'open')
  const [mine, status, sections] = await Promise.all([listMyTickets(admin.email, filter), curtisStatus(), getAdminSections()])
  const unread = mine.counts.unread

  return (
    <>
      <PageHeader
        title="Support"
        description={`Ask ${MASCOT_NAME}, report a problem, or ask for something new. Your tickets and their progress are here.`}
        help={{
          what: 'Where you get help with the back office, and tell the developers about problems and ideas.',
          points: [
            `${MASCOT_NAME} can answer “how do I…?” questions, look things up for you, and file a ticket with you. He’s also behind the round seal button at the bottom right of every page.`,
            '“Just file a ticket” sends a ticket straight to the developers, without the chat.',
            'My tickets lists only the tickets you filed. A blue dot means something changed that you haven’t seen yet.',
            ...(sections.includes('support') ? ['You’re a developer, so the Support inbox has everyone’s tickets.'] : []),
          ],
        }}
        actions={
          sections.includes('support') ? (
            <Link href="/portal/admin/support/" className="text-[12px] font-medium text-adm-blue-bright hover:underline">
              Open the Support inbox
            </Link>
          ) : undefined
        }
      >
        <StatGrid>
          <Stat hero label="Open" value={num(mine.counts.open)} sub="your tickets" help="Your tickets that aren’t finished yet: New, Seen, In progress or Waiting on you." />
          <Stat label="Updated" value={num(unread)} tone="info" sub="not seen yet" help="Your tickets (open or closed) with a reply or a status change you haven’t opened yet. They have a blue dot in the list." />
          <Stat label="Closed" value={num(mine.counts.closed)} tone="info" help="Your tickets that are Resolved or Won’t fix." />
        </StatGrid>
      </PageHeader>

      <div className="grid gap-2 xl:grid-cols-[minmax(0,1fr)_420px]">
        <Panel
          title="My tickets"
          tone="sales"
          meta={`${num(mine.rows.length)} shown`}
          help={{
            what: 'Every ticket you filed, with where it’s at.',
            points: [
              'New: we have it. Seen: a developer sorted it. In progress: someone is working on it.',
              'Waiting on you: we asked you something. Open the ticket and add a comment.',
              'Resolved: it’s done. If it isn’t right, add a comment and it opens again.',
              'Click a ticket to see replies, pictures and videos, and to add a comment.',
            ],
          }}
          actions={
            <span className="flex items-center gap-0.5">
              <Segmented options={MY_FILTERS.map((f) => ({ ...f, count: mine.counts[f.key] }))} value={filter} param="show" base={BASE} params={{}} />
              <InfoTip label="Which tickets" help="Open: not finished yet. Closed: Resolved or Won’t fix. All: everything you filed." size="xs" />
            </span>
          }
        >
          {mine.missing ? (
            <Empty>The support tables aren’t set up yet.</Empty>
          ) : mine.rows.length === 0 ? (
            <Empty>{filter === 'open' ? 'No open tickets. If something’s wrong or missing, file one on the right.' : 'No tickets here yet.'}</Empty>
          ) : (
            <ul className="divide-y divide-adm-line-soft">
              {mine.rows.map((t) => (
                <li key={t.id} data-row="" className="flex cursor-pointer flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 transition-colors hover:bg-adm-ink/[0.03]">
                  <span className="flex w-full min-w-0 items-center gap-2 sm:w-auto sm:flex-1">
                    {t.unread ? <span className="h-2 w-2 shrink-0 rounded-full bg-adm-blue-bright" aria-label="Updated" /> : <span className="h-2 w-2 shrink-0" aria-hidden="true" />}
                    <span className="shrink-0 text-[12px] tabular-nums text-adm-muted">#{t.number}</span>
                    <CellLink href={myTicketHref(t.id)} className="min-w-0 truncate text-[13px]">
                      {t.subject}
                    </CellLink>
                  </span>
                  <span className="flex flex-wrap items-center gap-1 pl-4 sm:pl-0">
                    <TypeBadge type={t.type} />
                    <UrgencyBadge urgency={t.urgency} />
                    <StatusBadge status={t.status} />
                    <span className="ml-1 text-[11.5px] text-adm-muted" title={t.updatedAt}>
                      {ago(t.updatedAt)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <div className="grid content-start gap-2">
          <Panel title={`Ask ${MASCOT_NAME}`} tone="dealers" help={`${MASCOT_NAME} is our AI helper. He only does what your role allows, and he always asks before he changes anything.`}>
            <AskCurtisCard available={status.available} reason={status.message} />
          </Panel>
          <Panel
            title="Just file a ticket"
            tone="info"
            help={{
              what: 'A ticket goes straight to the developers. Pick what kind it is and how soon it’s needed, then say what happened.',
              points: [
                'Bug: something is broken. Something isn’t working for me: you’re stuck or need help. Feature request: an idea.',
                'Urgent: it stops your work or affects customers now. Wishlist: it can wait.',
                'Add a picture or a short video if it helps. The page, the time and your browser are added for you.',
              ],
            }}
          >
            <SupportPageForm pageLabel="Admin › Support" />
          </Panel>
        </div>
      </div>
    </>
  )
}
