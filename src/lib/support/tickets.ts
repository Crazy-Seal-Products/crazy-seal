import { createAdminClient } from '@/lib/supabase/admin'
import { sendEmail } from '@/lib/email/gmail'
import { siteOrigin } from '@/lib/pro/auth'
import { isDemoEmail } from '@/lib/contractor/demo'

/**
 * The support queue (support_tickets + support_messages). Everything that
 * needs a person lands here: customer hand-offs, auto-flagged and sampled
 * customer chats, dealer support requests, feedback and feature requests.
 * Owners of the queue are the staff in support_reviewers.
 */

export const TICKET_KINDS = [
  { key: 'customer_handoff', label: 'Customer asked for a person', short: 'Hand-off', group: 'customers' },
  { key: 'auto_flag', label: 'Flagged customer chat', short: 'Auto-flag', group: 'ai' },
  { key: 'review_sample', label: 'Random review sample', short: 'Sample', group: 'ai' },
  { key: 'dealer_support', label: 'Dealer support request', short: 'Dealer', group: 'dealers' },
  { key: 'general_feedback', label: 'Feedback', short: 'Feedback', group: 'feedback' },
  { key: 'feature_request', label: 'Feature request', short: 'Feature', group: 'feedback' },
  { key: 'bug', label: 'Bug', short: 'Bug', group: 'feedback' },
  { key: 'staff_support', label: 'Support issue', short: 'Support', group: 'feedback' },
] as const
export type TicketKind = (typeof TICKET_KINDS)[number]['key']

export const TICKET_STATUSES = [
  { key: 'new', label: 'New' },
  { key: 'triaged', label: 'Triaged' },
  { key: 'in_progress', label: 'In progress' },
  { key: 'waiting', label: 'Waiting on them' },
  { key: 'resolved', label: 'Resolved' },
  { key: 'wont_fix', label: 'Won’t fix' },
] as const
export type TicketStatus = (typeof TICKET_STATUSES)[number]['key']
export const OPEN_STATUSES: TicketStatus[] = ['new', 'triaged', 'in_progress', 'waiting']

export const TICKET_CAUSES = [
  { key: '', label: 'Not set' },
  { key: 'missing_knowledge', label: 'Missing or outdated info' },
  { key: 'wrong_answer', label: 'AI got it wrong' },
  { key: 'wrong_source', label: 'AI used the wrong page' },
  { key: 'prompt', label: 'Instructions / tone' },
  { key: 'tool', label: 'Lookup broken' },
  { key: 'site_bug', label: 'Site or portal bug' },
  { key: 'model', label: 'Model limitation' },
  { key: 'not_ai', label: 'Not an AI problem' },
  { key: 'feature', label: 'Feature request' },
] as const

export const FIX_TYPES = [
  { key: '', label: 'Not fixed yet' },
  { key: 'knowledge', label: 'Added knowledge' },
  { key: 'prompt', label: 'Changed instructions' },
  { key: 'code', label: 'Code change' },
  { key: 'model', label: 'Changed model' },
  { key: 'none', label: 'No change needed' },
] as const

export const PRIORITIES = [
  { key: 'low', label: 'Low' },
  { key: 'normal', label: 'Normal' },
  { key: 'high', label: 'High' },
] as const

export interface Ticket {
  id: string
  number: number
  kind: TicketKind
  status: TicketStatus
  priority: 'low' | 'normal' | 'high'
  subject: string
  conversation_id: string | null
  pro_user_id: string | null
  staff_email: string | null
  contact_name: string | null
  contact_email: string | null
  contact_phone: string | null
  cause: string | null
  fix_type: string | null
  resolution: string | null
  assignee_email: string | null
  screen_reasons: string[] | null
  pro_unread: boolean
  /** Migration 059: the staff member who filed it hasn't opened a reply or status change yet. */
  staff_unread?: boolean
  /** Migration 059: what a staff ticket was filed from (page, browser, role, urgency, classifier). */
  meta?: Record<string, unknown> | null
  created_at: string
  updated_at: string
  resolved_at: string | null
  last_reply_at: string | null
}

export interface TicketMessage {
  id: string
  ticket_id: string
  author_type: 'customer' | 'pro' | 'staff' | 'system'
  author_name: string | null
  author_email: string | null
  body: string
  internal: boolean
  created_at: string
}

export function kindLabel(kind: string): string {
  return TICKET_KINDS.find((k) => k.key === kind)?.label ?? kind
}

export function statusLabel(status: string): string {
  return TICKET_STATUSES.find((s) => s.key === status)?.label ?? status
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

function paragraphs(text: string): string {
  return escapeHtml(text).split(/\n{2,}/).map((p) => `<p style="margin:0 0 12px">${p.replace(/\n/g, '<br>')}</p>`).join('')
}

function emailShell(body: string): string {
  return `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1a1a1a;max-width:600px">${body}<p style="margin-top:24px;color:#666;font-size:13px">Crazy Seal · (800) 963-0131 · info@crazyseal.com</p></div>`
}

export async function reviewerEmails(): Promise<string[]> {
  const { data } = await createAdminClient().from('support_reviewers').select('staff_email')
  return (data ?? []).map((r) => r.staff_email as string)
}

/** Kinds that email the queue owners as soon as they arrive. Auto-flags and samples just wait in the queue. */
const ALERT_KINDS: TicketKind[] = ['customer_handoff', 'dealer_support', 'general_feedback', 'feature_request', 'bug', 'staff_support']

/** Kinds added by migration 059, and what they're filed as until it is applied. */
const KIND_BEFORE_059: Partial<Record<TicketKind, TicketKind>> = { bug: 'general_feedback', staff_support: 'general_feedback' }

/** A column (or table) a migration adds isn't there yet: PostgREST's and Postgres's codes. */
export function isMissingColumn(error: { code?: string; message?: string } | null | undefined): boolean {
  return ['PGRST204', '42703'].includes(error?.code ?? '') || /could not find the .* column|column .* does not exist/i.test(error?.message ?? '')
}

export async function createTicket(input: {
  kind: TicketKind
  subject: string
  body: string
  author: { type: TicketMessage['author_type']; name?: string | null; email?: string | null }
  conversationId?: string | null
  proUserId?: string | null
  staffEmail?: string | null
  contact?: { name?: string | null; email?: string | null; phone?: string | null }
  priority?: Ticket['priority']
  screenReasons?: string[]
  /** Staff tickets: where it was filed from (saved once migration 059 adds the column). */
  meta?: Record<string, unknown> | null
}): Promise<Ticket | null> {
  // A View as demo's login (src/lib/contractor/demo.ts) never reaches the support queue: its callers
  // say so first (DEMO_REFUSAL); this is the backstop.
  if (isDemoEmail(input.contact?.email) || isDemoEmail(input.author.email)) return null
  const supabase = createAdminClient()
  const row: Record<string, unknown> = {
    kind: input.kind,
    subject: input.subject.slice(0, 200),
    conversation_id: input.conversationId ?? null,
    pro_user_id: input.proUserId ?? null,
    staff_email: input.staffEmail ?? null,
    contact_name: input.contact?.name ?? null,
    contact_email: input.contact?.email?.toLowerCase() ?? null,
    contact_phone: input.contact?.phone ?? null,
    priority: input.priority ?? 'normal',
    screen_reasons: input.screenReasons ?? null,
    ...(input.meta ? { meta: input.meta } : {}),
  }
  const insert = () => supabase.from('support_tickets').insert(row).select().single()
  let { data, error } = await insert()
  // Before migration 059: no meta column, and no bug / staff_support kinds (the check refuses them).
  // The ticket is still filed, as Feedback, with its real type kept in the subject.
  if (error && isMissingColumn(error) && 'meta' in row) {
    console.error('[support] support_tickets.meta missing (apply 059_agent_support.sql); filing without it')
    delete row.meta
    ;({ data, error } = await insert())
  }
  const before059 = KIND_BEFORE_059[input.kind]
  if (error?.code === '23514' && before059) {
    console.error(`[support] ticket kind ${input.kind} not allowed yet (apply 059_agent_support.sql); filing as ${before059}`)
    row.kind = before059
    row.subject = `[${kindLabel(input.kind)}] ${input.subject}`.slice(0, 200)
    ;({ data, error } = await insert())
  }
  if (error) {
    // 23505: this chat already has an automatic ticket of this kind.
    if (error.code !== '23505') console.error('[support] ticket not created', error.message)
    return null
  }
  const ticket = data as Ticket
  await supabase.from('support_messages').insert({
    ticket_id: ticket.id,
    author_type: input.author.type,
    author_name: input.author.name ?? null,
    author_email: input.author.email ?? null,
    body: input.body.slice(0, 10_000),
  })

  if (ALERT_KINDS.includes(ticket.kind)) {
    await alertReviewers(ticket, input.body).catch((err) => console.error('[support] alert failed', err))
  }
  return ticket
}

export function adminTicketUrl(id: string): string {
  return `${siteOrigin()}/portal/admin/support/${id}/`
}

async function alertReviewers(ticket: Ticket, body: string) {
  const to = await reviewerEmails()
  if (!to.length) return
  const who = ticket.contact_name || ticket.contact_email || ticket.staff_email || 'A dealer'
  await sendEmail({
    to,
    subject: `[Support #${ticket.number}] ${kindLabel(ticket.kind)}: ${ticket.subject}`,
    html: emailShell(
      `<p style="margin:0 0 12px"><strong>${escapeHtml(kindLabel(ticket.kind))}</strong> from ${escapeHtml(who)}</p>${paragraphs(body)}<p><a href="${adminTicketUrl(ticket.id)}">Open in the admin</a></p>`,
    ),
  })
}

export async function getTicket(id: string): Promise<Ticket | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const { data } = await createAdminClient().from('support_tickets').select('*').eq('id', id).maybeSingle()
  return (data as Ticket | null) ?? null
}

export async function getTicketMessages(ticketId: string, includeInternal: boolean): Promise<TicketMessage[]> {
  let query = createAdminClient().from('support_messages').select('*').eq('ticket_id', ticketId).order('created_at', { ascending: true })
  if (!includeInternal) query = query.eq('internal', false)
  const { data } = await query
  return (data ?? []) as TicketMessage[]
}

async function proEmail(proUserId: string): Promise<{ email: string; name: string | null } | null> {
  const { data } = await createAdminClient().from('pro_users').select('email, display_name, business_name').eq('id', proUserId).maybeSingle()
  return data ? { email: data.email as string, name: (data.business_name || data.display_name) as string | null } : null
}

/**
 * Adds a reply to a ticket. A public staff reply emails the customer or
 * dealer and marks the ticket "Waiting on them"; a reply from the customer
 * or dealer moves it back to "In progress" and tells the assignee.
 */
export async function addTicketReply(
  ticket: Ticket,
  reply: { authorType: TicketMessage['author_type']; name?: string | null; email?: string | null; body: string; internal?: boolean },
): Promise<void> {
  const supabase = createAdminClient()
  const internal = reply.authorType === 'staff' && Boolean(reply.internal)
  const { error } = await supabase.from('support_messages').insert({
    ticket_id: ticket.id,
    author_type: reply.authorType,
    author_name: reply.name ?? null,
    author_email: reply.email ?? null,
    body: reply.body.slice(0, 10_000),
    internal,
  })
  if (error) throw new Error(`Could not save the reply: ${error.message}`)

  const now = new Date().toISOString()
  const patch: Record<string, unknown> = { updated_at: now }
  if (!internal) patch.last_reply_at = now

  if (reply.authorType === 'staff' && !internal) {
    if (ticket.pro_user_id) patch.pro_unread = true
    // A staff member's own ticket: the dot on their Support link, and an email only when switched on.
    const staffTicket = isStaffTicket(ticket)
    if (staffTicket) patch.staff_unread = true
    await updateTicketRow(ticket.id, patch)
    // Waiting on them, only while it's still open as it is now: a resolve that landed meanwhile stays.
    // A staff member's own ticket keeps the status the developer set: a reply there is often just
    // news ("looking at it now"), and "Waiting on you" would tell them they owe an answer.
    if (!staffTicket) await supabase.from('support_tickets').update({ status: 'waiting' }).eq('id', ticket.id).in('status', OPEN_STATUSES)
    if (!staffTicket || staffEmailsOn()) {
      await emailRequester(ticket, reply.body, reply.name ?? 'Crazy Seal Support').catch((err) => console.error('[support] reply email failed', err))
    }
    return
  }

  if (reply.authorType === 'customer' || reply.authorType === 'pro') {
    await supabase.from('support_tickets').update(patch).eq('id', ticket.id)
    // Their reply puts it back in front of staff: waiting, resolved and won't fix all reopen, as the
    // ticket is when the reply lands (a resolve that landed meanwhile is reopened too).
    await supabase
      .from('support_tickets')
      .update({ status: 'in_progress', resolved_at: null })
      .eq('id', ticket.id)
      .in('status', ['waiting', 'resolved', 'wont_fix'])
    const to = ticket.assignee_email ? [ticket.assignee_email] : await reviewerEmails()
    if (to.length) {
      await sendEmail({
        to,
        subject: `[Support #${ticket.number}] New reply: ${ticket.subject}`,
        html: emailShell(`${paragraphs(reply.body)}<p><a href="${adminTicketUrl(ticket.id)}">Open in the admin</a></p>`),
      }).catch((err) => console.error('[support] assignee email failed', err))
    }
    return
  }

  await supabase.from('support_tickets').update(patch).eq('id', ticket.id)
}

async function emailRequester(ticket: Ticket, body: string, fromName: string) {
  if (ticket.pro_user_id) {
    const pro = await proEmail(ticket.pro_user_id)
    if (!pro) return
    await sendEmail({
      to: pro.email,
      subject: `Re: ${ticket.subject} [Support #${ticket.number}]`,
      html: emailShell(
        `<p style="margin:0 0 12px">${escapeHtml(fromName)} replied to your support request:</p>${paragraphs(body)}<p><a href="${siteOrigin()}/portal/support/?ticket=${ticket.id}">View and reply in your portal</a></p>`,
      ),
    })
    return
  }
  if (ticket.contact_email) {
    await sendEmail({
      to: ticket.contact_email,
      subject: `Re: ${ticket.subject} [Crazy Seal Support #${ticket.number}]`,
      html: emailShell(
        `<p style="margin:0 0 12px">Hi${ticket.contact_name ? ` ${escapeHtml(ticket.contact_name.split(' ')[0])}` : ''},</p>${paragraphs(body)}<p style="margin:0 0 12px">— ${escapeHtml(fromName)}, Crazy Seal Support</p><p style="color:#666;font-size:13px">Just reply to this email to answer us.</p>`,
      ),
      replyTo: 'info@crazyseal.com',
    })
  }
}

/**
 * Sets status, and the resolved time when it closes or reopens. A dealer's ticket that closes shows
 * as unread in their portal; a staff member's ticket shows every status change as unread (the dot on
 * their Support link), since that is how they follow it.
 */
export function statusPatch(status: TicketStatus, ticket?: Pick<Ticket, 'pro_user_id' | 'staff_email'>): Record<string, unknown> {
  const closed = status === 'resolved' || status === 'wont_fix'
  return {
    status,
    updated_at: new Date().toISOString(),
    resolved_at: closed ? new Date().toISOString() : null,
    ...(closed && ticket?.pro_user_id ? { pro_unread: true } : {}),
    ...(ticket && isStaffTicket(ticket) ? { staff_unread: true } : {}),
  }
}

/** A ticket a staff member filed from the admin (it shows under their My tickets). */
export function isStaffTicket(t: Pick<Ticket, 'staff_email' | 'pro_user_id'>): boolean {
  return Boolean(t.staff_email) && !t.pro_user_id
}

/** Emails to staff about their own tickets (replies and status changes). Off unless SUPPORT_STAFF_EMAILS=on. */
export function staffEmailsOn(): boolean {
  return (process.env.SUPPORT_STAFF_EMAILS ?? '').trim().toLowerCase() === 'on'
}

/** Columns migration 059 adds to support_tickets; a write leaves them out until it is applied. */
const COLUMNS_059 = ['staff_unread', 'meta'] as const

/** The patch without 059's columns. */
export function without059(patch: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...patch }
  for (const c of COLUMNS_059) delete copy[c]
  return copy
}

/** Updates one ticket. Before migration 059, a patch naming its columns is saved without them. */
export async function updateTicketRow(id: string, patch: Record<string, unknown>) {
  const supabase = createAdminClient()
  let result = await supabase.from('support_tickets').update(patch).eq('id', id)
  if (result.error && isMissingColumn(result.error) && COLUMNS_059.some((c) => c in patch)) {
    result = await supabase.from('support_tickets').update(without059(patch)).eq('id', id)
  }
  return result
}

/** Emails the dealer that their request was resolved (they see it in the Support tab too). */
export async function notifyResolved(ticket: Ticket, resolution: string | null): Promise<void> {
  if (!ticket.pro_user_id) return
  const pro = await proEmail(ticket.pro_user_id)
  if (!pro) return
  await sendEmail({
    to: pro.email,
    subject: `Resolved: ${ticket.subject} [Support #${ticket.number}]`,
    html: emailShell(
      `<p style="margin:0 0 12px">Your ${escapeHtml(kindLabel(ticket.kind).toLowerCase())} has been marked resolved.</p>${resolution ? paragraphs(resolution) : ''}<p><a href="${siteOrigin()}/portal/support/?ticket=${ticket.id}">View it in your portal</a></p>`,
    ),
  }).catch((err) => console.error('[support] resolved email failed', err))
}
