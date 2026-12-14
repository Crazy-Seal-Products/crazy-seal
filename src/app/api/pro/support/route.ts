import { NextRequest, NextResponse } from 'next/server'
import { getProUser } from '@/lib/pro/auth'
import { NO_ACCOUNT_ID } from '@/lib/pro/view-as'
import { createAdminClient } from '@/lib/supabase/admin'
import { assistantOpen, DEALER_CHAT_LIMIT } from '@/lib/ai/config'
import { isAssistantConfigured } from '@/lib/ai/chat'
import { createTicket } from '@/lib/support/tickets'
import { linkAttachments, readAttachments } from '@/lib/support/attachments'
import { DEMO_REFUSAL, isDemoEmail } from '@/lib/contractor/demo'

/** The dealer's Support tab: their recent chats and their requests. */
export async function GET() {
  const user = await getProUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const supabase = createAdminClient()
  const [chats, tickets] = await Promise.all([
    supabase
      .from('ai_conversations')
      .select('id, title, message_count, created_at, last_message_at')
      .eq('assistant', 'dealer')
      .eq('pro_user_id', user.id)
      // Not Crazy Curtis's chats (the corner button's, src/lib/agent/dealer): they reopen there, with their cards.
      .or('prompt_version.is.null,prompt_version.not.ilike.curtis-dealer*')
      .order('last_message_at', { ascending: false })
      .limit(DEALER_CHAT_LIMIT),
    supabase
      .from('support_tickets')
      .select('id, number, kind, status, subject, pro_unread, created_at, updated_at, last_reply_at')
      .eq('pro_user_id', user.id)
      .order('updated_at', { ascending: false })
      .limit(100),
  ])
  return NextResponse.json({
    chats: chats.data ?? [],
    tickets: tickets.data ?? [],
    chatLimit: DEALER_CHAT_LIMIT,
    assistantOn: assistantOpen('dealer') && isAssistantConfigured('dealer'),
  })
}

/** "Send feedback": general feedback / knowledge, or a feature request. */
export async function POST(request: NextRequest) {
  const user = await getProUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  // A View as demo (src/lib/contractor/demo.ts) sends Crazy Seal nothing: feedback, support or a design request.
  if (isDemoEmail(user.email)) return NextResponse.json({ error: DEMO_REFUSAL }, { status: 403 })

  const body = (await request.json().catch(() => null)) as { kind?: string; subject?: string; body?: string; attachments?: unknown } | null
  const kind = body?.kind === 'feature_request' || body?.kind === 'dealer_support' ? body.kind : 'general_feedback'
  const text = body?.body?.trim().slice(0, 4000) ?? ''
  const subject = body?.subject?.trim().slice(0, 150) || text.split('\n')[0].slice(0, 100)
  if (!text) return NextResponse.json({ error: 'Write a few words first.' }, { status: 400 })

  const ticket = await createTicket({
    kind,
    subject,
    body: text,
    author: { type: 'pro', name: user.business_name || user.display_name, email: user.email },
    // A base view (View as of someone with no account) has no account to file it under; staff still get it.
    proUserId: user.id === NO_ACCOUNT_ID ? null : user.id,
    contact: { name: user.business_name || user.display_name, email: user.email, phone: user.phone },
  })
  if (!ticket) return NextResponse.json({ error: 'Could not send. Please try again.' }, { status: 500 })
  // Photos from Crazy Curtis's message box (when the plain form stands in for him): only uploads
  // signed for this account (/api/portal/curtis/uploads) are taken.
  const photos = readAttachments(body?.attachments, user.email)
  if (photos.length) await linkAttachments({ ticketId: ticket.id, attachments: photos }).catch((err) => console.error('[pro/support] photos not linked', err))
  return NextResponse.json({ ok: true, id: ticket.id, number: ticket.number })
}
