import { NextRequest, NextResponse } from 'next/server'
import { MAX_USER_CHARS, isConfigured } from '@/lib/ai/config'
import { titleFrom } from '@/lib/ai/chat'
import type { ChatFile } from '@/lib/ai/providers'
import { createConversation, getConversation, getMessages, type Conversation } from '@/lib/ai/store'
import { agentTurnResponse, conversationView } from '@/lib/agent/run'
import { checkBeforeTurn, curtisStatus } from '@/lib/agent/limits'
import { writeAudit } from '@/lib/agent/audit'
import { staffActor } from '@/lib/agent/staff/agent'
import { CURTIS_LIVE } from '@/lib/agent/live/agent'
import { isLiveChat, LIVE_NAME, liveSettings } from '@/lib/agent/live/config'
import { cleanWork } from '@/lib/agent/live/work'
import { readAttachment } from '@/lib/support/attachments'
import { isStaffTicketType, isUrgency, MAX_ATTACHMENTS } from '@/lib/support/staff-types'
import { CROSS_ORIGIN, sameOrigin } from '@/lib/security/origin'

/**
 * Curtis Live (docs/agents/architecture.md, section 7b): one message, with the
 * work board as the browser has it and any pictures or PDFs sent with it.
 * Any signed-in staff member, from this site only; what he can do is what
 * their role can (his tools are filtered by it). The same switch and limits as
 * the support Curtis, counted separately. The answer streams as NDJSON (see
 * src/lib/agent/run.ts), with { t: 'work', item } whenever the board changes.
 * By voice (src/lib/agent/live/voice.ts) the message is what was said out loud, `voice.said` is what
 * GPT-Live said meanwhile, and the answer is handed back for it to speak.
 */

export const maxDuration = 120

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * By voice: what his voice said since his last answer (context only, cut short), and the cards that
 * were on screen before the person started saying this (a spoken yes may press only one of those).
 */
function voiceFrom(v: Record<string, unknown>): { said: string[]; cardsSeen: string[] } {
  const list = (raw: unknown) => (Array.isArray(raw) ? raw : []).filter((s): s is string => typeof s === 'string')
  return {
    said: list(v.said).slice(-12).map((s) => s.slice(0, 400)),
    cardsSeen: list(v.cardsSeen).filter((id) => UUID_RE.test(id)).slice(-20),
  }
}

/** Their own Curtis Live chat, or null. */
async function ownChat(id: unknown, email: string): Promise<Conversation | null> {
  if (typeof id !== 'string') return null
  const c = await getConversation(id)
  return c && c.assistant === 'staff' && c.staff_email === email && isLiveChat(c) ? c : null
}

/** The pictures and PDFs sent with this message, as the model reads them (only the sender's own uploads). */
function filesFrom(handles: unknown, email: string) {
  const files: ChatFile[] = []
  const attachments: string[] = []
  const seen = new Set<string>()
  for (const handle of Array.isArray(handles) ? handles.slice(0, MAX_ATTACHMENTS) : []) {
    const a = readAttachment(handle, email)
    if (!a || seen.has(a.key)) continue
    seen.add(a.key)
    const name = a.url.split('/').pop()
    if (a.kind === 'screenshot') {
      files.push({ kind: 'image', url: a.url, name: name || 'picture' })
      attachments.push(handle)
    } else if (a.kind === 'document') {
      // PDFs are for the model only. They cannot be attached to a support ticket.
      files.push({ kind: 'pdf', url: a.url, name: name || 'document.pdf' })
    }
  }
  return { files, attachments }
}

function ticketReviewFrom(raw: unknown, attachments: string[]) {
  if (!raw || typeof raw !== 'object') return
  const { id, kind, urgency } = raw as Record<string, unknown>
  if (typeof id === 'string' && UUID_RE.test(id) && isStaffTicketType(kind) && isUrgency(urgency)) return { id, kind, urgency, attachments }
}

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: CROSS_ORIGIN }, { status: 403 })
  const actor = await staffActor()
  if (!actor) return NextResponse.json({ error: 'Your session ended. Sign in again.' }, { status: 401 })
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const { files, attachments } = filesFrom(body?.files, actor.email)
  const typed = typeof body?.message === 'string' ? body.message.trim() : ''
  const message = typed || (files.length ? 'Here you go.' : '')
  if (!message) return NextResponse.json({ error: 'Say or type something first.' }, { status: 400 })
  if (message.length > MAX_USER_CHARS) return NextResponse.json({ error: `Please keep messages under ${MAX_USER_CHARS} characters.` }, { status: 400 })

  const status = await curtisStatus()
  if (!status.available || !isConfigured(liveSettings().model)) {
    const reason = status.available ? 'not_configured' : status.reason
    const message = reason === 'not_configured' ? 'can’t answer right now' : 'is switched off for now'
    return NextResponse.json({ error: `${LIVE_NAME} ${message}. Use the ticket button in Live to contact the developers.`, code: reason }, { status: 503 })
  }

  let conversation: Conversation | null = null
  if (body?.conversationId) {
    conversation = await ownChat(body.conversationId, actor.email)
    if (!conversation) return NextResponse.json({ error: 'That conversation wasn’t found. Start a new one.', restart: true }, { status: 404 })
  }
  const turnsSoFar = conversation ? (await getMessages(conversation.id)).filter((m) => m.role === 'user').length : 0
  const limit = await checkBeforeTurn({ agent: CURTIS_LIVE.id, who: actor.email, turnsSoFar, floors: CURTIS_LIVE.limitFloors })
  if (!limit.ok) {
    await writeAudit([{ agent: CURTIS_LIVE.id, conversationId: conversation?.id ?? null, actor, tool: 'limits', risk: null, outcome: 'capped', detail: limit.limit }])
    return NextResponse.json({ error: limit.message.replace(/ File a ticket below.*$/, ''), limit: limit.limit }, { status: limit.status })
  }

  const page = (body?.page && typeof body.page === 'object' ? body.page : {}) as Record<string, unknown>
  const browser = (body?.browser && typeof body.browser === 'object' ? body.browser : {}) as Record<string, unknown>
  conversation ??= await createConversation({
    assistant: 'staff',
    title: titleFrom(message),
    model: liveSettings().model,
    staffEmail: actor.email,
    pageUrl: str(page.path, 500),
    promptVersion: CURTIS_LIVE.promptVersion,
  })

  return agentTurnResponse(CURTIS_LIVE, actor, conversation, {
    message,
    page: { path: str(page.path, 500) || '/portal/admin/live/', label: str(page.label, 80) || LIVE_NAME },
    attachments,
    ticketReview: ticketReviewFrom(body?.ticketReview, attachments),
    browser: { userAgent: str(browser.userAgent, 400) || (request.headers.get('user-agent') ?? '').slice(0, 400), viewport: str(browser.viewport, 20), timeZone: str(browser.timeZone, 60) },
    work: cleanWork(body?.work, actor.sections),
    panels: { sidebar: body?.sidebar === true, activity: body?.activity === true },
    files,
    ...(body?.voice && typeof body.voice === 'object' ? { voice: voiceFrom(body.voice as Record<string, unknown>) } : {}),
  })
}

/** Coming back to the page: the conversation so far, with its cards. */
export async function GET(request: NextRequest) {
  const actor = await staffActor()
  if (!actor) return NextResponse.json({ error: 'Your session ended. Sign in again.' }, { status: 401 })
  const conversation = await ownChat(request.nextUrl.searchParams.get('conversationId'), actor.email)
  if (!conversation) return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
  // Direct writes are recorded as actions but were never cards (their outcome was on the board).
  const view = await conversationView(conversation.id, { hideDirect: true })
  return NextResponse.json({ conversationId: conversation.id, ...view }, { headers: { 'Cache-Control': 'no-store' } })
}
