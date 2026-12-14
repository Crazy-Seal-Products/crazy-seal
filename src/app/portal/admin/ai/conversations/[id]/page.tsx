import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { MessagesSquare } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { dateTime, num } from '@/lib/portal/admin/format'
import { createAdminClient } from '@/lib/supabase/admin'
import { getConversation, getMessages } from '@/lib/ai/store'
import { kindLabel } from '@/lib/support/tickets'
import { BackLink, HelpLabel, KV, PageHeader } from '@/components/portal/admin/ui'
import { PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelGrid, PanelHeading, PanelNote, PanelStat } from '@/components/portal/admin/PagePanel'
import { Transcript } from '@/components/portal/admin/support/Transcript'

type Params = Promise<{ id: string }>

export const metadata: Metadata = { title: 'Chat' }

/**
 * One chat with an AI helper, word for word, in one box. The chat's facts and the tickets made
 * from it are in the right-hand panel (PagePanel).
 */
export default async function AiConversationPage({ params }: { params: Params }) {
  await requirePortalAdmin(['ai_review', 'support'])
  const id = (await params).id
  const conversation = await getConversation(id)
  if (!conversation) notFound()
  const supabase = createAdminClient()
  const [messages, tickets, pro] = await Promise.all([
    getMessages(id),
    supabase.from('support_tickets').select('id, number, kind, status').eq('conversation_id', id).then((r) => r.data ?? []),
    conversation.pro_user_id
      ? supabase.from('pro_users').select('email, business_name, display_name').eq('id', conversation.pro_user_id).maybeSingle().then((r) => r.data)
      : null,
  ])
  const answers = messages.filter((m) => m.role === 'assistant')
  const failed = answers.filter((m) => m.error).length
  const cost = answers.reduce((s, m) => s + Number(m.cost_usd ?? 0), 0)
  // Site visitors' chats are shown with emails and phone numbers hidden unless they asked for a person.
  const hidePii = conversation.assistant === 'customer' && !tickets.some((t) => t.kind === 'customer_handoff')

  return (
    <>
      <BackLink href="/portal/admin/ai/?tab=chats">Chats</BackLink>
      <PageHeader
        title={conversation.title || 'Chat'}
        helpLabel="this chat"
        help={{
          what: 'One chat with our AI helpers, word for word. Read it to check the AI’s answers were right.',
          points: [
            '“Them” is the person. “Assistant” is the AI.',
            'Under each answer: how long it took, and what it cost. Click “sources” to see what the AI read or looked up.',
            'When it started and its last message, who it was with and the AI’s details are in the panel on the right (the Summary button on smaller screens).',
            'If the chat has a ticket (in that panel), open it to note what went wrong and how it was fixed.',
          ],
        }}
      />

      <PagePanel
        title="This chat"
        help={{
          what: 'The facts about this chat, and the support tickets made from it.',
          points: ['Answers and cost count the AI’s answers in this chat.', 'Press a ticket to open it.'],
        }}
      >
        <PanelStat hero label="Answers" value={num(answers.length)} sub={`${num(failed)} failed`} help="The AI’s answers in this chat, and how many ended with an error." />
        <PanelGrid>
          <PanelStat compact label="Cost" value={`$${cost.toFixed(4)}`} help="About what we pay the AI company for this chat’s answers, in US dollars." />
          <PanelStat
            compact
            label="Sampled"
            value={conversation.sampled ? 'Yes' : 'No'}
            help="Yes means this chat was picked at random for a person to check, even if nothing looked wrong."
          />
        </PanelGrid>
        <PanelHeading>Details</PanelHeading>
        <KV
          rows={[
            [
              <HelpLabel key="al" help="Which AI helper: customer (the website chat), dealer (the Pro Hub helper) or staff (the admin Assistant).">
                Assistant
              </HelpLabel>,
              conversation.assistant,
            ],
            ['Who', pro ? pro.business_name || pro.display_name || pro.email : conversation.staff_email || 'Site visitor'],
            ['Started', dateTime(conversation.created_at)],
            ['Last message', dateTime(conversation.last_message_at)],
            ['Model', conversation.model ?? '—'],
            [
              <HelpLabel key="pl" help="Which version of the AI’s written instructions was used. It changes when we change how the AI should behave.">
                Prompt
              </HelpLabel>,
              conversation.prompt_version ?? '—',
            ],
            ['Started on', conversation.page_url || '—'],
            [
              <HelpLabel key="sl" help="What our AI checker decided: “support_issue” means something seems to have gone wrong, “inquiry” means a normal question.">
                Screen
              </HelpLabel>,
              conversation.screen ? `${conversation.screen.kind}${conversation.screen.reasons.length ? `: ${conversation.screen.reasons.join(', ')}` : ''}` : '—',
            ],
          ]}
        />
        <PanelHeading help="Support inbox tickets made from this chat. Click a number to open one.">Tickets</PanelHeading>
        {tickets.length ? (
          tickets.map((t) => <PanelStat key={t.id} label={`#${t.number}`} value={kindLabel(t.kind)} sub={t.status} href={`/portal/admin/support/${t.id}/`} />)
        ) : (
          <PanelNote>No tickets for this chat.</PanelNote>
        )}
      </PagePanel>

      <PageBox
        icon={<MessagesSquare />}
        title="Transcript"
        meta={`${num(messages.length)} ${messages.length === 1 ? 'message' : 'messages'}${hidePii ? ' · emails and phones hidden' : ''}`}
        help={
          hidePii
            ? 'Everything said in the chat. Emails and phone numbers are hidden to protect the customer, because they didn’t ask to talk to a person.'
            : 'Everything said in the chat, oldest first.'
        }
      >
        <Transcript messages={messages} hidePii={hidePii} />
      </PageBox>
    </>
  )
}
