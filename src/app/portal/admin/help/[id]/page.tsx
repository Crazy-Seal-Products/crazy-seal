import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Check, LifeBuoy } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { getAdminSections, requirePortalAdmin } from '@/lib/portal/admin/auth'
import { dateTime } from '@/lib/portal/admin/format'
import { ticketAttachments } from '@/lib/support/attachments'
import { canSeeTicket, isFiler, markSeen } from '@/lib/support/staff'
import { commentOnMyTicket, setMyTicketUrgency } from '@/lib/support/staff-actions'
import { cleanSubject, STATUS_FOR_FILER, STATUS_STEPS, staffTypeOf, URGENCIES, urgencyOf } from '@/lib/support/staff-types'
import { getTicket, getTicketMessages, OPEN_STATUSES } from '@/lib/support/tickets'
import { BackLink, HelpLabel, KV, PageHeader } from '@/components/portal/admin/ui'
import { BoxSection, PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel } from '@/components/portal/admin/PagePanel'
import { StatusSelect } from '@/components/portal/admin/controls'
import { AttachmentGallery } from '@/components/curtis/AttachmentGallery'
import { StatusBadge, TypeBadge, UrgencyBadge } from '@/components/curtis/badges'
import { CommentBox } from '@/components/curtis/CommentBox'

type Params = Promise<{ id: string }>

export const metadata: Metadata = { title: 'Ticket' }

/** "1 message", "3 messages". */
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

/** Around a part that brings its own padding (p-3): lines it up with the section's title. */
const INSET = 'px-1 @lg:px-3'

const URGENCY_HELP = 'Urgent: it stops your work or affects customers now. Wishlist: it can wait. You can change it while the ticket is open.'

/**
 * One staff ticket, as the person who filed it sees it: where it's at, the
 * replies (never the developers' internal notes), the pictures and videos,
 * and a box to comment. Developers can open it too; they reply from the
 * Support inbox. One box holds it all; the ticket's details are in the
 * right-hand panel (PagePanel), except the urgency menu, which stays on the page.
 */
export default async function MyTicketPage({ params }: { params: Params }) {
  const admin = await requirePortalAdmin('help')
  const [ticket, sections] = await Promise.all([getTicket((await params).id), getAdminSections()])
  if (!ticket || !canSeeTicket(ticket, { email: admin.email, sections })) notFound()
  const filer = isFiler(ticket, admin.email)
  const [messages, attachments] = await Promise.all([getTicketMessages(ticket.id, false), ticketAttachments(ticket.id)])
  if (filer) await markSeen(ticket, admin.email)

  const type = staffTypeOf(ticket)
  const urgency = urgencyOf(ticket.priority)
  const open = OPEN_STATUSES.includes(ticket.status)
  const meta = (ticket.meta ?? {}) as { page?: string | null; page_label?: string | null; browser?: string | null; via?: string | null }
  const step = ticket.status === 'resolved' || ticket.status === 'wont_fix' ? 2 : ticket.status === 'new' ? 0 : 1
  // The person who filed it can change the urgency while it's open; everyone else sees it.
  const canSetUrgency = filer && open

  return (
    <>
      <BackLink href="/portal/admin/help/">Support</BackLink>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-adm-muted">#{ticket.number}</span> {cleanSubject(ticket.subject)}
          </span>
        }
        helpLabel="this ticket"
        help={{
          what: filer ? 'A ticket you filed. You can see where it’s at, read replies and add comments.' : 'A ticket someone else filed. Reply to it from the Support inbox.',
          points: [
            `${STATUS_FOR_FILER[ticket.status]?.label}: ${STATUS_FOR_FILER[ticket.status]?.hint}`,
            'Only you and the developers can see this ticket.',
            ...(filer ? ['Adding a comment to a closed ticket opens it again.'] : []),
            'The line under the box’s title says when it was filed, and by whom when it isn’t yours. Its details are in the panel on the right (the Details button on smaller screens).',
          ],
        }}
        actions={
          <span className="flex flex-wrap items-center gap-1.5">
            <TypeBadge type={type} />
            <UrgencyBadge urgency={urgency} />
            <StatusBadge status={ticket.status} />
            {sections.includes('support') && (
              <Link href={`/portal/admin/support/${ticket.id}/`} className="ml-1 text-[12px] font-medium text-adm-blue-bright hover:underline">
                Open in the Support inbox
              </Link>
            )}
          </span>
        }
      />

      <PagePanel title="Details" help="Where this ticket came from, added for you when it was filed.">
        <KV
          rows={[
            ['Type', <TypeBadge key="t" type={type} />],
            [
              <HelpLabel key="ul" help={URGENCY_HELP}>
                Urgency
              </HelpLabel>,
              <UrgencyBadge key="u" urgency={urgency} />,
            ],
            ['Status', <StatusBadge key="s" status={ticket.status} />],
            ['Filed', dateTime(ticket.created_at)],
            ...(meta.page ? ([['Page', <Link key="p" href={meta.page} className="break-all text-adm-blue-bright hover:underline">{meta.page_label || meta.page}</Link>]] as [string, React.ReactNode][]) : []),
            ...(meta.via ? ([['Filed with', meta.via === 'curtis' ? 'Crazy Curtis' : 'The ticket form']] as [string, string][]) : []),
            ...(meta.browser ? ([['Browser', meta.browser]] as [string, string][]) : []),
            ...(ticket.resolved_at ? ([['Closed', dateTime(ticket.resolved_at)]] as [string, string][]) : []),
          ]}
        />
      </PagePanel>

      <PageBox
        icon={<LifeBuoy />}
        title={filer ? 'Your ticket' : 'Ticket'}
        meta={`Filed ${dateTime(ticket.created_at)}${filer ? '' : ` by ${ticket.contact_name ?? ticket.staff_email ?? 'staff'}`}`}
        helpLabel="this ticket’s parts"
        help={{
          what: filer ? 'Your ticket in one place: where it’s at, what we did, every reply, and its pictures and videos.' : 'This ticket in one place: where it’s at, what we did, every reply, and its pictures and videos.',
          points: [...(canSetUrgency ? ['Change the urgency beside Progress. It saves as soon as you pick.'] : []), ...(filer ? ['Add a comment under the conversation.'] : [])],
        }}
        summary="Details"
      >
        <BoxSection
          title="Progress"
          help="Where your ticket is. Most tickets go from New to In progress to Resolved."
          actions={
            canSetUrgency ? (
              <span className="flex items-center gap-1.5 text-[12px] text-adm-muted">
                <HelpLabel help={URGENCY_HELP}>Urgency</HelpLabel>
                <StatusSelect value={urgency ?? ''} options={[...(urgency ? [] : [{ key: '', label: 'Not set' }]), ...URGENCIES]} action={setMyTicketUrgency.bind(null, ticket.id)} label="Urgency" />
              </span>
            ) : undefined
          }
        >
          <ol className="flex items-center gap-1 py-1" aria-label="Ticket progress">
            {STATUS_STEPS.map((s, i) => {
              const done = i < step || (i === step && i === 2)
              const current = i === step
              const label = i === 2 && ticket.status === 'wont_fix' ? 'Won’t fix' : i === 1 && ticket.status === 'waiting' ? 'Waiting on you' : STATUS_FOR_FILER[s].label
              return (
                <li key={s} className="flex min-w-0 flex-1 items-center gap-1.5">
                  <span
                    className={twMerge(
                      'grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-semibold ring-1',
                      done ? 'bg-adm-green/15 text-adm-green ring-adm-green/40' : current ? 'bg-adm-blue-bright/15 text-adm-blue-bright ring-adm-blue-bright/50' : 'text-adm-faint ring-adm-line',
                    )}
                  >
                    {done ? <Check className="h-3.5 w-3.5" /> : i + 1}
                  </span>
                  <span className={twMerge('truncate text-[12px]', current ? 'font-semibold text-adm-ink' : 'text-adm-muted')}>{label}</span>
                  {i < STATUS_STEPS.length - 1 && <span className={twMerge('mx-1 hidden h-px flex-1 @sm:block', i < step ? 'bg-adm-green/50' : 'bg-adm-line')} aria-hidden="true" />}
                </li>
              )
            })}
          </ol>
        </BoxSection>

        {ticket.resolution && !open && (
          <BoxSection title="What we did" help="The developers’ note on how this was resolved.">
            <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-adm-text">{ticket.resolution}</p>
          </BoxSection>
        )}

        <BoxSection
          flush
          title="Conversation"
          meta={plural(messages.length, 'message')}
          help={{
            what: 'Your ticket and every reply, oldest first.',
            points: ['Replies from the developers show their name.', ...(filer ? ['Add a comment below to answer a question or add detail.', 'Tap the microphone next to Add comment to say it instead of typing; tap ■ when you’re done.'] : ['Developers reply from the Support inbox.'])],
          }}
        >
          <ol className={twMerge('mt-1 divide-y divide-adm-line-soft border-t border-adm-line-soft', filer && 'border-b')}>
            {messages.map((m) => {
              const mine = m.author_email?.toLowerCase() === ticket.staff_email?.toLowerCase() && m.author_type === 'staff'
              return (
                <li key={m.id} className={twMerge('px-4 py-2.5 @lg:px-6', !mine && m.author_type === 'staff' && 'bg-adm-blue-bright/[0.05]')}>
                  <p className="mb-1 flex flex-wrap items-center gap-2 text-[11px] text-adm-muted">
                    <span className="font-semibold text-adm-soft">{mine ? (filer ? 'You' : m.author_name || 'Filer') : m.author_type === 'system' ? m.author_name || 'Crazy Seal' : `${m.author_name || 'Crazy Seal'} (developer)`}</span>
                    <span>{dateTime(m.created_at)}</span>
                  </p>
                  <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-adm-text">{m.body}</p>
                </li>
              )
            })}
          </ol>
          {filer && (
            <div className={INSET}>
              <CommentBox action={commentOnMyTicket.bind(null, ticket.id)} closed={!open} />
            </div>
          )}
        </BoxSection>

        {attachments.length > 0 && (
          <BoxSection flush title="Pictures and videos" meta={`${attachments.length}`} help="The screenshots and videos on this ticket. Tap a picture to see it full size. If a video won’t play, use Download.">
            <div className={INSET}>
              <AttachmentGallery attachments={attachments} />
            </div>
          </BoxSection>
        )}
      </PageBox>
    </>
  )
}
