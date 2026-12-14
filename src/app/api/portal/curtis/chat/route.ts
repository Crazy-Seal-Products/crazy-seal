import { after, NextRequest, NextResponse } from 'next/server'
import { assistantSettings, MAX_USER_CHARS } from '@/lib/ai/config'
import { titleFrom } from '@/lib/ai/chat'
import { createConversation, getConversation, getMessages, pruneDealerChats, type Conversation } from '@/lib/ai/store'
import { agentTurnResponse, conversationView } from '@/lib/agent/run'
import { checkBeforeTurn } from '@/lib/agent/limits'
import { writeAudit } from '@/lib/agent/audit'
import { CURTIS_DEALER, contractorActor } from '@/lib/agent/dealer/agent'
import { NO_ACCOUNT } from '@/lib/agent/dealer/status'
import { isDealerCurtisChat } from '@/lib/agent/dealer/prompt'
import { CROSS_ORIGIN, sameOrigin } from '@/lib/security/origin'

/**
 * Crazy Curtis in the contractor portal (docs/agents/architecture.md, section
 * 7). Any signed-in portal account, from this site only. Every limit is
 * checked before the message reaches the model (with the contractors' own
 * counters, 'curtis-dealer'); a refusal after which the chat's box should
 * send to the Crazy Seal team instead says so (fallback: true). Its message
 * says only why: the chat adds, once, where their message goes.
 */

export const maxDuration = 120

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')

/** Their own chat with Curtis (not one of the Support page's older agent chats), or null. */
async function ownChat(id: unknown, proUserId: string): Promise<Conversation | null> {
  if (typeof id !== 'string') return null
  const c = await getConversation(id)
  return c && c.assistant === 'dealer' && c.pro_user_id === proUserId && isDealerCurtisChat(c) ? c : null
}

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: CROSS_ORIGIN }, { status: 403 })
  const actor = await contractorActor()
  if (!actor) return NextResponse.json({ error: 'Your session ended. Sign in again.' }, { status: 401 })
  // A base view (View as of someone with no account) has no account to keep the chat under.
  if (!actor.account.hasAccount) {
    return NextResponse.json({ error: NO_ACCOUNT, fallback: true }, { status: 400 })
  }
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const message = typeof body?.message === 'string' ? body.message.trim() : ''
  if (!message) return NextResponse.json({ error: 'Type a message first.' }, { status: 400 })
  if (message.length > MAX_USER_CHARS) return NextResponse.json({ error: `Please keep messages under ${MAX_USER_CHARS} characters.` }, { status: 400 })

  let conversation: Conversation | null = null
  if (body?.conversationId) {
    conversation = await ownChat(body.conversationId, actor.proUserId)
    if (!conversation) return NextResponse.json({ error: 'That chat wasn’t found. Start a new one.', restart: true }, { status: 404 })
  }
  const turnsSoFar = conversation ? (await getMessages(conversation.id)).filter((m) => m.role === 'user').length : 0
  const limit = await checkBeforeTurn({ agent: CURTIS_DEALER.id, who: actor.email, turnsSoFar, audience: 'contractor' })
  if (!limit.ok) {
    await writeAudit([{ agent: CURTIS_DEALER.id, conversationId: conversation?.id ?? null, actor, tool: 'limits', risk: null, outcome: 'capped', detail: limit.limit }])
    return NextResponse.json({ error: limit.message, fallback: limit.fallback, limit: limit.limit }, { status: limit.status })
  }

  const page = (body?.page && typeof body.page === 'object' ? body.page : {}) as Record<string, unknown>
  const browser = (body?.browser && typeof body.browser === 'object' ? body.browser : {}) as Record<string, unknown>
  if (!conversation) {
    conversation = await createConversation({
      assistant: 'dealer',
      title: titleFrom(message),
      model: assistantSettings(CURTIS_DEALER.assistant).model,
      proUserId: actor.proUserId,
      pageUrl: str(page.path, 500),
      promptVersion: CURTIS_DEALER.promptVersion,
    })
    // An account keeps its newest chats (DEALER_CHAT_LIMIT, with the Support page's); a chat with a request stays.
    const proId = actor.proUserId
    after(() => pruneDealerChats(proId).catch((err) => console.error('[portal-curtis] prune failed', err)))
  }

  return agentTurnResponse(CURTIS_DEALER, actor, conversation, {
    message,
    page: { path: str(page.path, 500), label: str(page.label, 80) },
    // Photos they added below the chat (signed handles; only their own are read), for a request.
    attachments: Array.isArray(body?.attachments) ? body.attachments.filter((h): h is string => typeof h === 'string').slice(0, 20) : [],
    // Training progress lives in their browser (the Training page keeps it there): lesson keys, short.
    portal: {
      training: Array.isArray(body?.training)
        ? body.training.filter((k): k is string => typeof k === 'string' && k.length <= 120).slice(0, 300)
        : [],
    },
    browser: { userAgent: str(browser.userAgent, 400) || (request.headers.get('user-agent') ?? '').slice(0, 400), viewport: str(browser.viewport, 20), timeZone: str(browser.timeZone, 60) },
  })
}

/** Reopening the panel: the chat so far, with its cards. */
export async function GET(request: NextRequest) {
  const actor = await contractorActor()
  if (!actor) return NextResponse.json({ error: 'Your session ended. Sign in again.' }, { status: 401 })
  const conversation = await ownChat(request.nextUrl.searchParams.get('conversationId'), actor.proUserId)
  if (!conversation) return NextResponse.json({ error: 'Chat not found' }, { status: 404 })
  return NextResponse.json({ conversationId: conversation.id, ...(await conversationView(conversation.id)) }, { headers: { 'Cache-Control': 'no-store' } })
}
