import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { twMerge } from 'tailwind-merge'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { dateTime } from '@/lib/portal/admin/format'
import { createAdminClient } from '@/lib/supabase/admin'
import { getConversation, getMessages } from '@/lib/ai/store'
import { listReviewers } from '@/lib/support/admin'
import {
  assignTicket,
  addKnowledgeNote,
  replyToTicket,
  saveEvalCase,
  saveResolution,
  setTicketField,
  setTicketStatus,
} from '@/lib/support/actions'
import { FIX_TYPES, getTicket, getTicketMessages, isStaffTicket, kindLabel, PRIORITIES, staffEmailsOn, TICKET_CAUSES, TICKET_STATUSES } from '@/lib/support/tickets'
import { ticketAttachments } from '@/lib/support/attachments'
import { AttachmentGallery } from '@/components/curtis/AttachmentGallery'
import { BackLink, Badge, CellLink, HelpLabel, KV, PageHeader, Panel } from '@/components/portal/admin/ui'
import { StatusSelect } from '@/components/portal/admin/controls'
import { EvalCaseForm, KnowledgeNoteForm, ReplyBox, ResolutionBox } from '@/components/portal/admin/support/forms'
import { Transcript } from '@/components/portal/admin/support/Transcript'

type Params = Promise<{ id: string }>

/** "1 message", "3 messages". */
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const t = await getTicket((await params).id)
  return { title: t ? `#${t.number} ${t.subject}` : 'Ticket' }
}

export default async function SupportTicketPage({ params }: { params: Params }) {
  await requirePortalAdmin('support')
  const ticket = await getTicket((await params).id)
  if (!ticket) notFound()

  const [thread, conversation, transcript, reviewers, pro, attachments] = await Promise.all([
    getTicketMessages(ticket.id, true),
    ticket.conversation_id ? getConversation(ticket.conversation_id) : null,
    ticket.conversation_id ? getMessages(ticket.conversation_id) : [],
    listReviewers(),
    ticket.pro_user_id
      ? createAdminClient().from('pro_users').select('id, email, display_name, business_name').eq('id', ticket.pro_user_id).maybeSingle().then((r) => r.data)
      : null,
    ticketAttachments(ticket.id),
  ])
  // A staff member's own ticket: they follow it under Support › My tickets.
  const staffTicket = isStaffTicket(ticket)

  // Customer chats that weren't handed off are reviewed with emails and phone numbers hidden.
  const hidePii = ticket.kind === 'auto_flag' || ticket.kind === 'review_sample'
  const canReply = Boolean(ticket.pro_user_id || ticket.contact_email)
  const firstQuestion = transcript.find((m) => m.role === 'user')?.content ?? ''
  const assistant = conversation?.assistant ?? (ticket.pro_user_id ? 'dealer' : 'customer')

  return (
    <>
      <BackLink href="/portal/admin/support/">Support inbox</BackLink>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-adm-muted">#{ticket.number}</span> {ticket.subject}
            <Badge tone={ticket.kind === 'customer_handoff' ? 'gold' : ticket.kind === 'auto_flag' ? 'warn' : 'info'}>{kindLabel(ticket.kind)}</Badge>
            {ticket.priority === 'high' && <Badge tone="bad">High priority</Badge>}
          </span>
        }
        description={`Opened ${dateTime(ticket.created_at)}${ticket.screen_reasons?.length ? ` · flagged for: ${ticket.screen_reasons.join(', ')}` : ''}`}
        helpLabel="this ticket"
        help={{
          what: 'One request that needs a person. Read what was said, reply, and note what fixed it.',
          points: [
            'The menu at the top right is the status. It saves as soon as you pick.',
            ...(ticket.pro_user_id ? ['Picking “Resolved” emails the dealer that it is done.'] : []),
            ticket.pro_user_id
              ? 'When you reply, the status changes to “Waiting on them”. When the dealer answers, it goes back to “In progress”.'
              : isStaffTicket(ticket)
                ? 'A staff member’s ticket keeps the status you pick when you reply: set “Waiting on them” yourself when you ask them something. Their comment moves it back to “In progress”.'
                : 'When you reply, the status changes to “Waiting on them”.',
          ],
        }}
        actions={<StatusSelect value={ticket.status} options={TICKET_STATUSES} action={setTicketStatus.bind(null, ticket.id, { status: ticket.status, lastReplyAt: ticket.last_reply_at })} label="Status" />}
      />

      <div className="grid gap-2 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="grid min-w-0 content-start gap-2">
          <Panel
            title="Conversation"
            tone="sales"
            meta={`${plural(thread.filter((m) => !m.internal).length, 'message')} · ${plural(thread.filter((m) => m.internal).length, 'note')}`}
            help={{
              what: 'Every message on this ticket, oldest first.',
              points: [
                ticket.pro_user_id
                  ? 'Reply: the dealer sees it in the Pro Hub and gets it by email.'
                  : staffTicket
                    ? 'Reply: the staff member sees it under Support › My tickets, with a dot until they open it. A status change shows there too.'
                    : canReply
                    ? 'Reply: we email it to them. If they answer that email, it goes to info@crazyseal.com, not to this ticket.'
                    : 'There is no email for this person, so you can only add internal notes.',
                'Internal note: only staff see it. Notes have a gold background.',
              ],
            }}
          >
            <ol className="divide-y divide-adm-line-soft">
              {thread.map((m) => (
                <li key={m.id} className={twMerge('px-3 py-2.5', m.internal && 'bg-adm-gold/[0.06]')}>
                  <p className="mb-1 flex flex-wrap items-center gap-2 text-[11px] text-adm-muted">
                    <span className="font-semibold text-adm-soft">
                      {m.author_name || (m.author_type === 'system' ? 'System' : m.author_email || m.author_type)}
                    </span>
                    <span>
                      {m.author_type !== 'staff'
                        ? m.author_type
                        : m.internal
                          ? 'internal note'
                          : staffTicket && m.author_email && m.author_email.toLowerCase() === ticket.staff_email?.toLowerCase()
                            ? 'filed it'
                            : 'staff reply'}
                    </span>
                    <span>{dateTime(m.created_at)}</span>
                  </p>
                  <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-adm-text">{m.body}</p>
                </li>
              ))}
            </ol>
            <div className="border-t border-adm-line">
              <ReplyBox
                action={replyToTicket.bind(null, ticket.id)}
                canReply={canReply}
                replyHint={
                  ticket.pro_user_id
                    ? 'Goes to their Pro Hub Support tab and by email.'
                    : staffTicket
                      ? staffEmailsOn()
                        ? `Shows under their Support › My tickets, and is emailed to ${ticket.contact_email}.`
                        : 'Shows under their Support › My tickets (staff emails are off).'
                      : `Emailed to ${ticket.contact_email}.`
                }
              />
            </div>
          </Panel>

          {attachments.length > 0 && (
            <Panel title="Pictures and videos" meta={`${attachments.length}`} help="Screenshots and videos the staff member attached. Click a picture for full size. If a video won’t play, use Download.">
              <AttachmentGallery attachments={attachments} />
            </Panel>
          )}

          {conversation && (
            <Panel
              title={conversation.assistant === 'customer' ? 'Chat with the site assistant' : conversation.assistant === 'dealer' ? 'Chat with the Pro Hub agent' : 'Chat with the staff assistant'}
              helpLabel="this chat"
              help={{
                what: 'The chat with our AI helper that this ticket came from. “Them” is the person, and “Assistant” is the AI.',
                points: [
                  'Under each answer you can see how long it took and what it cost. Click “sources” to see what the AI read.',
                  ...(hidePii ? ['Emails and phone numbers are hidden, to protect the customer’s privacy.'] : []),
                ],
              }}
              meta={`${conversation.model ?? ''} · prompt ${conversation.prompt_version ?? '—'}${hidePii ? ' · emails and phones hidden' : ''}`}
              actions={
                <CellLink href={`/portal/admin/ai/conversations/${conversation.id}/`} className="text-[11.5px] font-medium">
                  Full view
                </CellLink>
              }
            >
              <Transcript messages={transcript} hidePii={hidePii} />
            </Panel>
          )}
        </div>

        <div className="grid content-start gap-2">
          <Panel title="Details" tone="info" help="Who handles this ticket, and why it happened. Each menu saves as soon as you pick.">
            <KV
              rows={[
                [
                  <HelpLabel key="al" help="The staff member handling this ticket. If nobody owns it, you become the owner when you reply or add a note.">
                    Owner
                  </HelpLabel>,
                  <StatusSelect key="a" value={ticket.assignee_email ?? ''} options={[{ key: '', label: 'Unassigned' }, ...reviewers.map((r) => ({ key: r.email, label: r.name }))]} action={assignTicket.bind(null, ticket.id)} label="Owner" />,
                ],
                ['Priority', <StatusSelect key="p" value={ticket.priority} options={PRIORITIES} action={setTicketField.bind(null, ticket.id, 'priority')} label="Priority" />],
                [
                  <HelpLabel key="cl" help="Why the problem happened, like missing facts or a wrong AI answer. The AI review page counts these.">
                    Cause
                  </HelpLabel>,
                  <StatusSelect key="c" value={ticket.cause ?? ''} options={TICKET_CAUSES} action={setTicketField.bind(null, ticket.id, 'cause')} label="Cause" />,
                ],
                [
                  <HelpLabel key="fl" help="What we changed to fix it, if anything.">
                    Fix
                  </HelpLabel>,
                  <StatusSelect key="f" value={ticket.fix_type ?? ''} options={FIX_TYPES} action={setTicketField.bind(null, ticket.id, 'fix_type')} label="Fix" />,
                ],
              ]}
            />
          </Panel>

          <Panel title="Who" tone="dealers">
            <KV
              rows={[
                ...(pro
                  ? ([
                      ['Dealer', pro.business_name || pro.display_name || pro.email],
                      ['Email', <a key="e" href={`mailto:${pro.email}`} className="text-adm-blue-bright hover:underline">{pro.email}</a>],
                    ] as [string, React.ReactNode][])
                  : []),
                ...(!pro && ticket.contact_name ? ([['Name', ticket.contact_name]] as [string, string][]) : []),
                ...(!pro && ticket.contact_email
                  ? ([['Email', <a key="e" href={`mailto:${ticket.contact_email}`} className="text-adm-blue-bright hover:underline">{ticket.contact_email}</a>]] as [string, React.ReactNode][])
                  : []),
                ...(ticket.contact_phone ? ([['Phone', <a key="p" href={`tel:${ticket.contact_phone}`} className="text-adm-blue-bright hover:underline">{ticket.contact_phone}</a>]] as [string, React.ReactNode][]) : []),
                ...(ticket.staff_email ? ([['Staff', ticket.staff_email]] as [string, string][]) : []),
                ...(conversation?.page_url ? ([['Started on', conversation.page_url]] as [string, string][]) : []),
                ...(!pro && !ticket.contact_email && !ticket.staff_email ? ([['Contact', 'Anonymous site visitor (no reply possible)']] as [string, string][]) : []),
              ]}
            />
          </Panel>

          <Panel
            title="Resolution"
            meta="shown to dealers when resolved"
            help="A short note on what was wrong and what fixed it. If a dealer sent this ticket, they see it once it is resolved."
          >
            <ResolutionBox initial={ticket.resolution ?? ''} action={saveResolution.bind(null, ticket.id)} />
          </Panel>

          <Panel
            title="Fix it: add knowledge"
            meta="the assistants use it from the next question"
            helpLabel="Add knowledge"
            help={{
              what: 'Teach our AI helpers a fact they got wrong or didn’t know. They use it from the next question.',
              points: ['“Everyone” lets all the helpers use it. “Dealers & staff only” keeps it from the website chat for customers.'],
            }}
          >
            <KnowledgeNoteForm action={addKnowledgeNote.bind(null, ticket.id)} />
          </Panel>

          <Panel
            title="Keep it fixed: save a test case"
            meta="rerun before prompt or model changes"
            helpLabel="Save a test case"
            help="Save the question, and the facts a good answer must include. Before the AI helpers are changed, these tests are run again to check old problems stay fixed."
          >
            <EvalCaseForm action={saveEvalCase.bind(null, ticket.id)} defaults={{ assistant, question: firstQuestion }} />
          </Panel>
        </div>
      </div>
    </>
  )
}
