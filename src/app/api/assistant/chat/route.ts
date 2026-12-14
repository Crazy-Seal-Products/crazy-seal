import { after, NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { assistantOpen, assistantSettings, MAX_USER_CHARS } from '@/lib/ai/config'
import { chatResponse, titleFrom } from '@/lib/ai/chat'
import { chatToken, passesHumanCheck, verifyChatToken } from '@/lib/ai/guard'
import { clientIp } from '@/lib/security/rate-limit'
import { chatMessageRefused, chatReadRefused, chatTurnRefused, newChatRefused, refusalHeaders, siteChatCeilingRefused } from '@/lib/ai/public-limits'
import { customerTools } from '@/lib/ai/tools'
import { screenCustomerConversation } from '@/lib/ai/screen'
import { createConversation, getConversation, getMessages, pruneCustomerChats } from '@/lib/ai/store'

/** The public site chat (crazyseal.com): Crazy Curtis. Its limits are in src/lib/ai/public-limits.ts. */

export const maxDuration = 120

export async function POST(request: NextRequest) {
  if (!assistantOpen('customer')) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  // The visitor's burst and daily limits, before anything else is read.
  const slow = await chatMessageRefused(request)
  if (slow) return NextResponse.json({ error: slow.error }, { status: slow.status, headers: refusalHeaders(slow) })
  const body = (await request.json().catch(() => null)) as {
    conversationId?: string
    token?: string
    message?: string
    turnstileToken?: string
    pageUrl?: string
    visitorId?: string
  } | null
  const message = typeof body?.message === 'string' ? body.message.trim() : ''
  if (!message) return NextResponse.json({ error: 'Type a message first.' }, { status: 400 })
  if (message.length > MAX_USER_CHARS) return NextResponse.json({ error: `Please keep messages under ${MAX_USER_CHARS} characters.` }, { status: 400 })

  let conversation
  let token: string | undefined
  if (body?.conversationId) {
    if (typeof body.conversationId !== 'string' || typeof body.token !== 'string' || !verifyChatToken(body.conversationId, body.token)) return NextResponse.json({ error: 'This chat has expired. Start a new one.' }, { status: 403 })
    conversation = await getConversation(body.conversationId)
    if (!conversation || conversation.assistant !== 'customer') return NextResponse.json({ error: 'This chat has expired. Start a new one.' }, { status: 404 })
    // A chat at its message limit gets no answer, so it doesn't use up the site's ceiling either.
    // Counted atomically, so messages sent at once can't all squeeze in under the limit.
    const full = await chatTurnRefused(conversation.id)
    if (full) return NextResponse.json({ error: full.error }, { status: full.status })
  } else {
    if (!(await passesHumanCheck(body?.turnstileToken, request))) {
      return NextResponse.json({ error: 'Please complete the verification and try again.', verify: true }, { status: 403 })
    }
    const tooMany = await newChatRefused(request)
    if (tooMany) return NextResponse.json({ error: tooMany.error }, { status: tooMany.status, headers: refusalHeaders(tooMany) })
  }

  // The whole site's AI answers today: the ceiling on what Curtis can cost. Counted last, so
  // messages turned away above don't use it up.
  const busy = await siteChatCeilingRefused()
  if (busy) return NextResponse.json({ error: busy.error }, { status: busy.status, headers: refusalHeaders(busy) })

  if (!conversation) {
    conversation = await createConversation({
      assistant: 'customer',
      title: titleFrom(message),
      model: assistantSettings('customer').model,
      visitorId: typeof body?.visitorId === 'string' ? body.visitorId.slice(0, 64) : null,
      pageUrl: typeof body?.pageUrl === 'string' ? body.pageUrl.slice(0, 2000) : null,
    })
    token = chatToken(conversation.id)
    // The new chat's first message counts toward its limit too.
    await chatTurnRefused(conversation.id)
  }

  const id = conversation.id
  after(async () => {
    await screenCustomerConversation(id).catch((err) => console.error('[site-chat] screen failed', err))
    await pruneCustomerChats().catch((err) => console.error('[site-chat] prune failed', err))
  })

  // The order lookup's tries count against this chat and this visitor's IP (src/lib/orders/lookup.ts).
  const tools = customerTools([`chat:${id}`, `ip:${clientIp(request) ?? 'unknown'}`])
  return chatResponse('customer', conversation, message, { token, tools })
}

/** Reopening the widget: the chat so far, plus any replies from the support team. */
export async function GET(request: NextRequest) {
  if (!assistantOpen('customer')) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  // The widget keeps its saved chat on a 429 and tries again later (only 403/404 mean the chat is gone).
  if (await chatReadRefused(request)) return NextResponse.json({ error: 'Too many tries. Please wait a few minutes.' }, { status: 429, headers: { 'Retry-After': '300' } })
  const id = request.nextUrl.searchParams.get('conversationId') ?? ''
  const token = request.nextUrl.searchParams.get('token')
  if (!verifyChatToken(id, token)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const conversation = await getConversation(id)
  if (!conversation || conversation.assistant !== 'customer') return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const messages = await getMessages(id)
  const { data: tickets } = await createAdminClient()
    .from('support_tickets')
    .select('id, number, status')
    .eq('conversation_id', id)
    .eq('kind', 'customer_handoff')
    // Newest first: `handoff` is the latest request (a closed one lets the customer ask again).
    .order('created_at', { ascending: false })
  const ticketIds = (tickets ?? []).map((t) => t.id as string)
  const { data: replies } = ticketIds.length
    ? await createAdminClient()
        .from('support_messages')
        .select('body, author_name, created_at')
        .in('ticket_id', ticketIds)
        .eq('author_type', 'staff')
        .eq('internal', false)
        .order('created_at')
    : { data: [] }

  return NextResponse.json({
    messages: messages
      .filter((m) => m.content || m.error)
      .map((m) => ({ role: m.role, content: m.content, failed: Boolean(m.error) && !m.content, at: m.created_at })),
    handoff: tickets?.[0] ? { number: tickets[0].number, status: tickets[0].status } : null,
    replies: (replies ?? []).map((r) => ({ body: r.body, from: r.author_name, at: r.created_at })),
  })
}
