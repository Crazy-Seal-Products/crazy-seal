import { NextRequest, NextResponse } from 'next/server'
import { assistantSettings, MAX_USER_CHARS } from '@/lib/ai/config'
import { titleFrom } from '@/lib/ai/chat'
import { createConversation, getConversation, getMessages, type Conversation } from '@/lib/ai/store'
import { agentTurnResponse, conversationView } from '@/lib/agent/run'
import { checkBeforeTurn } from '@/lib/agent/limits'
import { writeAudit } from '@/lib/agent/audit'
import { CURTIS_STAFF, staffActor } from '@/lib/agent/staff/agent'
import { isCurtisChat } from '@/lib/agent/staff/prompt'
import { CROSS_ORIGIN, sameOrigin } from '@/lib/security/origin'

/**
 * Crazy Curtis for staff (docs/agents/architecture.md, section 6). Any
 * signed-in staff member, from this site only. Every limit is checked before
 * the message reaches the model; a refusal that should send the person to
 * the plain ticket form says so (fallback: true).
 */

export const maxDuration = 120

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')

/** Their own chat with Curtis (not one of their Assistant chats), or null. */
async function ownChat(id: unknown, email: string): Promise<Conversation | null> {
  if (typeof id !== 'string') return null
  const c = await getConversation(id)
  return c && c.assistant === 'staff' && c.staff_email === email && isCurtisChat(c) ? c : null
}

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: CROSS_ORIGIN }, { status: 403 })
  const actor = await staffActor()
  if (!actor) return NextResponse.json({ error: 'Your session ended. Sign in again.' }, { status: 401 })
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const message = typeof body?.message === 'string' ? body.message.trim() : ''
  if (!message) return NextResponse.json({ error: 'Type a message first.' }, { status: 400 })
  if (message.length > MAX_USER_CHARS) return NextResponse.json({ error: `Please keep messages under ${MAX_USER_CHARS} characters.` }, { status: 400 })

  let conversation: Conversation | null = null
  if (body?.conversationId) {
    conversation = await ownChat(body.conversationId, actor.email)
    if (!conversation) return NextResponse.json({ error: 'That chat wasn’t found. Start a new one.', restart: true }, { status: 404 })
  }
  const turnsSoFar = conversation ? (await getMessages(conversation.id)).filter((m) => m.role === 'user').length : 0
  const limit = await checkBeforeTurn({ agent: CURTIS_STAFF.id, who: actor.email, turnsSoFar })
  if (!limit.ok) {
    await writeAudit([{ agent: CURTIS_STAFF.id, conversationId: conversation?.id ?? null, actor, tool: 'limits', risk: null, outcome: 'capped', detail: limit.limit }])
    return NextResponse.json({ error: limit.message, fallback: limit.fallback, limit: limit.limit }, { status: limit.status })
  }

  const page = (body?.page && typeof body.page === 'object' ? body.page : {}) as Record<string, unknown>
  const browser = (body?.browser && typeof body.browser === 'object' ? body.browser : {}) as Record<string, unknown>
  conversation ??= await createConversation({
    assistant: 'staff',
    title: titleFrom(message),
    model: assistantSettings(CURTIS_STAFF.assistant).model,
    staffEmail: actor.email,
    pageUrl: str(page.path, 500),
    promptVersion: CURTIS_STAFF.promptVersion,
  })

  return agentTurnResponse(CURTIS_STAFF, actor, conversation, {
    message,
    page: { path: str(page.path, 500), label: str(page.label, 80) },
    attachments: Array.isArray(body?.attachments) ? body.attachments.filter((h): h is string => typeof h === 'string').slice(0, 20) : [],
    browser: { userAgent: str(browser.userAgent, 400) || (request.headers.get('user-agent') ?? '').slice(0, 400), viewport: str(browser.viewport, 20), timeZone: str(browser.timeZone, 60) },
  })
}

/** Reopening the panel: the chat so far, with its cards. */
export async function GET(request: NextRequest) {
  const actor = await staffActor()
  if (!actor) return NextResponse.json({ error: 'Your session ended. Sign in again.' }, { status: 401 })
  const conversation = await ownChat(request.nextUrl.searchParams.get('conversationId'), actor.email)
  if (!conversation) return NextResponse.json({ error: 'Chat not found' }, { status: 404 })
  return NextResponse.json({ conversationId: conversation.id, ...(await conversationView(conversation.id)) }, { headers: { 'Cache-Control': 'no-store' } })
}
