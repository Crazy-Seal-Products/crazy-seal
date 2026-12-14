import type { Metadata } from 'next'
import { Inbox } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { ago, dateTime, num } from '@/lib/portal/admin/format'
import { one, pageNum, pick, type SearchParams } from '@/lib/portal/admin/params'
import { listReviewers, listTickets, QUEUES, queueCounts, STATUS_FILTERS } from '@/lib/support/admin'
import { TICKET_KINDS, statusLabel } from '@/lib/support/tickets'
import { Badge, CellLink, Empty, hrefWith, InfoTip, PageHeader, Pagination, SearchBox, Segmented, Table, TBody, Td, Th, THead, Tr } from '@/components/portal/admin/ui'
import { PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelNote, PanelStat } from '@/components/portal/admin/PagePanel'

export const metadata: Metadata = { title: 'Support inbox' }

const BASE = '/portal/admin/support/'

const KIND_TONE = {
  customer_handoff: 'gold',
  auto_flag: 'warn',
  review_sample: 'neutral',
  dealer_support: 'good',
  general_feedback: 'info',
  feature_request: 'info',
  bug: 'bad',
  staff_support: 'warn',
} as const

const STATUS_TONE = { new: 'gold', triaged: 'info', in_progress: 'good', waiting: 'neutral', resolved: 'neutral', wont_fix: 'neutral' } as const

/** The title bar's words: the status filter, then the queue ("Open dealer tickets"). */
const STATUS_WORD: Record<(typeof STATUS_FILTERS)[number]['key'], string> = { open: 'Open', new: 'New', mine: 'My open', closed: 'Closed', all: 'All' }
const QUEUE_NOUN: Record<(typeof QUEUES)[number]['key'], string> = {
  all: 'tickets',
  customers: 'customer tickets',
  dealers: 'dealer tickets',
  ai: 'AI review tickets',
  feedback: 'staff & feedback tickets',
}

/**
 * The Developers' support inbox: every ticket, in one box. The queues are its tabs; the status
 * filter and the search are in the strip under the title bar. The open counts that sat in tiles on
 * top are in the right-hand panel (PagePanel).
 */
export default async function SupportInboxPage({ searchParams }: { searchParams: SearchParams }) {
  const admin = await requirePortalAdmin('support')
  const sp = await searchParams
  const queue = pick(sp.queue, QUEUES, 'all')
  const status = pick(sp.status, STATUS_FILTERS, 'open')
  const q = one(sp.q)
  const page = pageNum(sp.page)
  const [data, counts, reviewers] = await Promise.all([listTickets({ queue, status, q, page, me: admin.email }), queueCounts(), listReviewers()])
  const params = { queue: queue === 'all' ? undefined : queue, status: status === 'open' ? undefined : status, q }
  const nameOf = (email: string | null) => (email ? reviewers.find((r) => r.email === email)?.name ?? email.split('@')[0] : '—')
  const owners = reviewers.map((r) => r.name).join(', ') || 'none set'
  // A queue's tab, keeping the status filter and the search.
  const queueHref = (key: string) => hrefWith(BASE, params, { queue: key === 'all' ? undefined : key, page: undefined })

  return (
    <>
      <PageHeader
        title="Support inbox"
        help={{
          what: 'Everything that needs a person to look at it. Each request is called a ticket.',
          points: [
            'Tickets come from customers who asked the website chat for a person (hand-offs), AI chats to check (flagged or sampled), dealers (requests from the Pro Hub), and staff (bugs, support issues, feedback and requests).',
            'Click a subject to open the ticket, read it and reply.',
            '“Open” means not finished yet. Finished tickets are Resolved or Won’t fix.',
            `Owners: ${owners}. They get an email when a customer, dealer or staff member sends a new one.`,
          ],
        }}
      />

      <PagePanel
        title="Support inbox"
        help={{
          what: 'How many tickets are open in each queue, and how many the list shows.',
          points: ['Press a queue to list its tickets.', 'The queue numbers count open tickets, whatever the status filter or search.', '“Showing” is how many tickets the list has, with the status filter and search.'],
        }}
      >
        <PanelStat
          hero
          label="Open"
          value={num(counts.all)}
          sub="all queues"
          href={queueHref('all')}
          active={queue === 'all'}
          help="Tickets of every kind that are not finished yet: New, Triaged, In progress or Waiting on them."
        />
        <PanelStat
          label="Customers"
          value={num(counts.customers)}
          href={queueHref('customers')}
          active={queue === 'customers'}
          help="Open tickets from website visitors who asked the chat to talk to a person."
        />
        <PanelStat
          label="Dealers"
          value={num(counts.dealers)}
          href={queueHref('dealers')}
          active={queue === 'dealers'}
          help="Open support requests from dealers, sent from the Pro Hub (the dealers’ part of our website)."
        />
        <PanelStat
          label="AI review"
          value={num(counts.ai)}
          href={queueHref('ai')}
          active={queue === 'ai'}
          help="Open tickets for customer chats with the AI helper. Some were flagged because something looked wrong. Others were picked at random to check."
        />
        <PanelStat
          label="Staff & feedback"
          value={num(counts.feedback)}
          href={queueHref('feedback')}
          active={queue === 'feedback'}
          help="Open bugs, support issues, feedback and feature ideas from staff (through Crazy Curtis or the ticket form) and from dealers."
        />
        <PanelStat label="Showing" value={num(data.total)} sub="with these filters" help="How many tickets match the tabs and search you picked." />
        <PanelNote>Owners: {owners}. They get an email for each new ticket.</PanelNote>
      </PagePanel>

      <PageBox
        icon={<Inbox />}
        title={`${STATUS_WORD[status]} ${QUEUE_NOUN[queue]}`}
        helpLabel="the ticket queues"
        help={{
          what: 'Which kind of tickets the list shows. The tabs switch it; the numbers on them count the open ones.',
          points: [
            'Customers: website visitors who asked the chat for a person.',
            'Dealers: support requests from the Pro Hub.',
            'AI review: customer chats with the AI helper, flagged or picked at random to check.',
            'Staff & feedback: bugs, support issues, feedback and feature ideas.',
            'The status filter and the search are under the tabs.',
          ],
        }}
        meta={`${num(data.total)} ${data.total === 1 ? 'ticket' : 'tickets'}${q ? ` matching “${q}”` : ''}`}
        tabsLabel="Ticket queues"
        tabs={QUEUES.map((o) => ({ key: o.key, label: o.label, count: o.key === 'all' ? counts.all : counts[o.key], href: queueHref(o.key) }))}
        value={queue}
        toolbar={
          <>
            <span className="flex min-w-0 max-w-full items-center gap-0.5">
              <Segmented options={STATUS_FILTERS} value={status} param="status" base={BASE} params={params} className="min-w-0" />
              <InfoTip
                label="Status filter"
                className="shrink-0"
                help={{
                  what: 'Which tickets to show.',
                  points: [
                    'Open: not finished yet. New: nobody has worked on it yet.',
                    'Assigned to me: open tickets you own. Closed: Resolved or Won’t fix.',
                  ],
                }}
              />
            </span>
            <SearchBox base={BASE} params={params} value={q} placeholder="Subject or #number…" />
          </>
        }
      >
        {data.missing ? (
          <Empty>The support tables aren’t set up yet. Run migration 019_ai_support.sql.</Empty>
        ) : (
          <>
            {data.rows.length === 0 ? (
              <Empty>Nothing here. Nice.</Empty>
            ) : (
              <Table>
                <THead>
                  <Th>#</Th>
                  <Th>Subject</Th>
                  <Th
                    help={{
                      what: 'Where the ticket came from.',
                      points: [
                        'Hand-off: a customer asked the website chat for a person.',
                        'Auto-flag: our AI checker thinks a customer chat shows a problem. Sample: a chat picked at random to check.',
                        'Dealer: a dealer asked for help. Feedback and Feature: comments and ideas.',
                        'Bug and Support: a staff member reported something broken, or needs help (from Crazy Curtis or the ticket form). High is Urgent, Low is Wishlist.',
                      ],
                    }}
                  >
                    Type
                  </Th>
                  <Th>From</Th>
                  <Th>Status</Th>
                  <Th help="The staff member handling the ticket.">Owner</Th>
                  <Th align="right">Updated</Th>
                </THead>
                <TBody>
                  {data.rows.map((t) => (
                    <Tr key={t.id}>
                      <Td className="tabular-nums text-adm-muted">{t.number}</Td>
                      <Td>
                        <CellLink href={`${BASE}${t.id}/`}>{t.subject}</CellLink>
                        {t.priority === 'high' && (
                          <span className="ml-1.5">
                            <Badge tone="bad">High</Badge>
                          </span>
                        )}
                      </Td>
                      <Td>
                        <Badge tone={KIND_TONE[t.kind]}>{TICKET_KINDS.find((k) => k.key === t.kind)?.short ?? t.kind}</Badge>
                      </Td>
                      <Td className="max-w-[180px] truncate">{t.contact_name || t.contact_email || t.staff_email || (t.kind === 'auto_flag' || t.kind === 'review_sample' ? 'Site visitor' : '—')}</Td>
                      <Td>
                        <Badge tone={STATUS_TONE[t.status]}>{statusLabel(t.status)}</Badge>
                      </Td>
                      <Td className="text-adm-muted">{nameOf(t.assignee_email)}</Td>
                      <Td align="right" className="whitespace-nowrap text-adm-muted" title={dateTime(t.updated_at)}>
                        {ago(t.updated_at)}
                      </Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
            )}
            <Pagination page={page} pages={data.pages} total={data.total} base={BASE} params={params} noun="tickets" />
          </>
        )}
      </PageBox>
    </>
  )
}
