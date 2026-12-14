import { NextRequest, NextResponse } from 'next/server'
import { sendEmail } from '@/lib/email/gmail'
import { assistantOpen, assistantSettings } from '@/lib/ai/config'
import { chatToken, passesHumanCheck, verifyChatToken } from '@/lib/ai/guard'
import { countHandoffForNewChat, handoffRefused, handoffSendRefused, refusalHeaders } from '@/lib/ai/public-limits'
import { createConversation, getConversation } from '@/lib/ai/store'
import { createTicket, escapeHtml } from '@/lib/support/tickets'
import { emailAddress } from '@/lib/forms/input'

/**
 * "Talk to a person" from the site chat: files a customer_handoff ticket with the chat attached,
 * and emails the customer that we got it. Its limits (per IP, per chat, per email address and
 * site-wide) are in src/lib/ai/public-limits.ts.
 */

/** A JSON field as trimmed text, or '' when it isn't text (a number, a list, an object). */
const str = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '')

export async function POST(request: NextRequest) {
  if (!assistantOpen('customer')) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const slow = await handoffRefused(request)
  if (slow) return NextResponse.json({ error: slow.error }, { status: slow.status, headers: refusalHeaders(slow) })
  const body = (await request.json().catch(() => null)) as {
    conversationId?: string
    token?: string
    name?: string
    email?: string
    phone?: string
    message?: string
    turnstileToken?: string
    pageUrl?: string
    website?: string
  } | null
  if (body?.website) return NextResponse.json({ ok: true, number: 0 })

  const name = str(body?.name, 120)
  // One plain address (it becomes the reply-to), or none.
  const email = emailAddress(body?.email) ?? ''
  const phone = str(body?.phone, 40) || null
  const message = str(body?.message, 4000)
  if (!name || !email) return NextResponse.json({ error: 'Please give your name and a valid email.' }, { status: 400 })
  if (!message) return NextResponse.json({ error: 'Tell us briefly what you need help with.' }, { status: 400 })

  let conversationId: string | null = null
  if (typeof body?.conversationId === 'string' && typeof body.token === 'string' && verifyChatToken(body.conversationId, body.token)) {
    const conversation = await getConversation(body.conversationId)
    if (conversation?.assistant === 'customer') conversationId = conversation.id
  }
  // Asking for a person before chatting: verify like any public form.
  if (!conversationId && !(await passesHumanCheck(body?.turnstileToken, request))) {
    return NextResponse.json({ error: 'Please complete the verification and try again.', verify: true }, { status: 403 })
  }
  // This connection's requests today, this chat's, the inbox's confirmations, and the whole site's.
  const tooMany = await handoffSendRefused(request, conversationId, email)
  if (tooMany) return NextResponse.json({ error: tooMany.error }, { status: tooMany.status, headers: refusalHeaders(tooMany) })
  if (!conversationId) {
    // Keep a (message-less) chat so the ticket has somewhere to show replies.
    const conversation = await createConversation({
      assistant: 'customer',
      title: `Hand-off: ${message.slice(0, 60)}`,
      model: assistantSettings('customer').model,
      pageUrl: str(body?.pageUrl, 2000) || null,
    })
    conversationId = conversation.id
    await countHandoffForNewChat(conversationId)
  }

  const ticket = await createTicket({
    kind: 'customer_handoff',
    subject: message.split('\n')[0].slice(0, 120),
    body: message,
    author: { type: 'customer', name, email },
    conversationId,
    contact: { name, email, phone },
  })
  if (!ticket) return NextResponse.json({ error: 'We couldn’t send that. Please call (800) 963-0131.' }, { status: 500 })

  await sendEmail({
    to: email,
    subject: `We got your message [Crazy Seal Support #${ticket.number}]`,
    html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1a1a1a;max-width:600px"><p>Hi ${escapeHtml(name.split(' ')[0])},</p><p>Thanks for reaching out. A member of the Crazy Seal team will reply by email, usually within one business day (Mon–Fri 9AM–6PM EST). If it’s urgent, call us at (800) 963-0131.</p><p style="color:#666;font-size:13px">Your request: ${escapeHtml(message.slice(0, 500))}</p></div>`,
    replyTo: 'info@crazyseal.com',
  }).catch((err) => console.error('[site-handoff] confirmation email failed', err))

  return NextResponse.json({ ok: true, number: ticket.number, conversationId, token: chatToken(conversationId) })
}
