import type { Metadata } from 'next'
import Link from 'next/link'
import { Plus } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { ago } from '@/lib/portal/admin/format'
import { one, type SearchParams } from '@/lib/portal/admin/params'
import { createAdminClient } from '@/lib/supabase/admin'
import { assistantSettings } from '@/lib/ai/config'
import { isAssistantConfigured, NOT_CONFIGURED_MESSAGE } from '@/lib/ai/chat'
import { getConversation, getMessages } from '@/lib/ai/store'
import { isCurtisChat } from '@/lib/agent/staff/prompt'
import { sendStaffFeedback } from '@/lib/support/actions'
import { PageHeader, Panel } from '@/components/portal/admin/ui'
import { AdminAssistant } from '@/components/portal/admin/support/AdminAssistant'
import { StaffFeedbackForm } from '@/components/portal/admin/support/forms'

export const metadata: Metadata = { title: 'Assistant' }

export default async function AdminAssistantPage({ searchParams }: { searchParams: SearchParams }) {
  const admin = await requirePortalAdmin('assistant')
  const sp = await searchParams
  const email = admin.email.toLowerCase()
  const wanted = one(sp.chat)

  const conversation = wanted ? await getConversation(wanted) : null
  // Crazy Curtis's chats are staff chats too, but they belong to his panel, not this page.
  const own = conversation && conversation.assistant === 'staff' && conversation.staff_email === email && !isCurtisChat(conversation) ? conversation : null
  const [messages, chats] = await Promise.all([
    own ? getMessages(own.id) : [],
    createAdminClient()
      .from('ai_conversations')
      .select('id, title, last_message_at, prompt_version')
      .eq('assistant', 'staff')
      .eq('staff_email', email)
      // Not Crazy Curtis's chats (stored as staff chats too); filtered again below to be sure.
      .or('prompt_version.is.null,prompt_version.not.like.curtis-staff*')
      .order('last_message_at', { ascending: false })
      .limit(20)
      .then((r) => (r.data ?? []).filter((c) => !isCurtisChat(c))),
  ])
  const settings = assistantSettings('staff')

  return (
    <>
      <PageHeader
        title="Assistant"
        description={`Ask about customers, orders, warranties and the products. Read-only. ${settings.model} · ${settings.effort} effort.`}
        help={{
          what: 'An AI helper for staff. Ask it about customers, orders, warranties and our products, in your own words.',
          points: [
            'It can only look things up. It never changes anything.',
            'AI can make mistakes. Check anything important before you tell a customer.',
            'Your past chats are on the left. Staff who review the AI can read them too.',
            'Use “Send feedback” on the right to report a wrong answer or ask for something new.',
          ],
        }}
      />
      <div className="grid gap-2 xl:grid-cols-[240px_minmax(0,1fr)_320px]">
        <Panel
          title="Your chats"
          help="Your last 20 chats with the Assistant. Click one to carry on. “New” starts a fresh chat."
          actions={
            <Link href="/portal/admin/assistant/" className="inline-flex items-center gap-1 text-[12px] font-medium text-adm-blue-bright hover:underline">
              <Plus className="h-3.5 w-3.5" /> New
            </Link>
          }
        >
          {chats.length ? (
            <ul className="max-h-[40vh] overflow-y-auto py-1 xl:max-h-[70vh]">
              {chats.map((c) => (
                <li key={c.id as string}>
                  <Link
                    href={`/portal/admin/assistant/?chat=${c.id}`}
                    className={twMerge('block px-3 py-1.5 text-[12.5px] hover:bg-adm-ink/[0.04]', own?.id === c.id ? 'bg-adm-blue-bright/10 text-adm-ink' : 'text-adm-text')}
                  >
                    <span className="block truncate">{(c.title as string) || 'Untitled'}</span>
                    <span className="text-[11px] text-adm-muted">{ago(c.last_message_at as string)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-3 py-2.5 text-[12.5px] text-adm-muted">No chats yet.</p>
          )}
        </Panel>

        {/* Below xl the chat comes first, and fits the screen (dvh follows the phone's real visible height). */}
        <Panel className="order-first h-[calc(100dvh-180px)] min-h-[320px] xl:order-none" bodyClassName="flex min-h-0 flex-col">
          <AdminAssistant
            chatId={own?.id ?? null}
            messages={messages
              .filter((m) => m.content || m.error)
              .map((m) => ({ role: m.role, content: m.content, failed: Boolean(m.error) && !m.content }))}
            disabledReason={isAssistantConfigured('staff') ? null : NOT_CONFIGURED_MESSAGE}
          />
        </Panel>

        <Panel
          title="Send feedback"
          tone="dealers"
          meta="goes to the Support inbox"
          help="Tell us a fact the Assistant should know, something that isn’t working, or a feature you’d like. It becomes a ticket in the Support inbox, and its owners get an email."
        >
          <StaffFeedbackForm action={sendStaffFeedback} />
        </Panel>
      </div>
    </>
  )
}
