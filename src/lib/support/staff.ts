import { createAdminClient } from '@/lib/supabase/admin'
import { siteOrigin } from '@/lib/pro/auth'
import { isMissingTable } from '@/lib/portal/admin/permissions'
import { roleLabel } from '@/lib/portal/admin/sections'
import { sendEmail } from '@/lib/email/gmail'
import { describeAttachment, linkAttachments, type AttachmentData } from './attachments'
import { cleanSubject, priorityFor, staffTypeOf, urgencyOf, type StaffTicketType, type Urgency } from './staff-types'
import {
  adminTicketUrl,
  createTicket,
  escapeHtml,
  isMissingColumn,
  isStaffTicket,
  OPEN_STATUSES,
  reviewerEmails,
  staffEmailsOn,
  updateTicketRow,
  type Ticket,
} from './tickets'

/**
 * Staff tickets: what staff file from the admin (the "Just file a ticket"
 * form, or Crazy Curtis after they confirm), and their own "My tickets".
 * Each person sees only the tickets they filed; developers see every ticket
 * in the Support inbox.
 */

export interface StaffActor {
  email: string
  name: string
  role: string
}

export interface FiledFrom {
  /** Path and query of the admin page. */
  path?: string | null
  /** Where the page sits in the sidebar, e.g. "Sales › Orders". */
  label?: string | null
  userAgent?: string | null
  /** "1536×864" */
  viewport?: string | null
  timeZone?: string | null
}

/** What the decisions layer thought, kept with the ticket for tuning. */
export interface Classified {
  type: StaffTicketType
  typeConfidence: number | null
  urgency: Urgency
  urgencyConfidence: number | null
  provider?: string | null
  model?: string | null
  /** The person changed what was suggested before filing. */
  changed?: boolean
}

export function browserName(ua: string): string {
  const browser =
    /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\/|FxiOS\//.test(ua) ? 'Firefox' : /Chrome\/|CriOS\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Unknown browser'
  const os =
    /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'unknown OS'
  return `${browser} on ${os}`
}

export function sentAt(timeZone: string): string {
  const opts: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }
  try {
    return `${new Date().toLocaleString('en-US', { ...opts, timeZone })} (${timeZone})`
  } catch {
    return `${new Date().toLocaleString('en-US', { ...opts, timeZone: 'America/Denver' })} (Mountain)`
  }
}

const adminPath = (path: string | null | undefined) => (String(path ?? '').startsWith('/portal/admin') ? String(path).slice(0, 500) : null)

/** The details block under a staff ticket: where, when, who, which browser. */
export function filedFromLines(actor: StaffActor, from: FiledFrom, via: 'form' | 'curtis'): string[] {
  const path = adminPath(from.path)
  return [
    `Page: ${String(from.label ?? '').slice(0, 80) || 'Admin'}${path ? ` · ${siteOrigin()}${path}` : ''}`,
    `Sent: ${sentAt(String(from.timeZone ?? '').slice(0, 60) || 'America/Denver')}`,
    `From: ${actor.name} <${actor.email}> · ${roleLabel(actor.role)}`,
    `Browser: ${browserName(String(from.userAgent ?? ''))} · window ${String(from.viewport ?? '').slice(0, 20) || 'unknown'}`,
    `Filed ${via === 'curtis' ? 'with Crazy Curtis' : 'with the ticket form'}`,
  ]
}

export type FileResult = { ok: true; ticket: Ticket; attached: number } | { ok: false; error: string }

/** Files a staff ticket, with its attachments. Used by the form and by Crazy Curtis's file_ticket tool. */
export async function createStaffTicket(input: {
  actor: StaffActor
  type: StaffTicketType
  urgency: Urgency
  /** One line. Defaults to the first line of the details. */
  title?: string | null
  details: string
  from: FiledFrom
  attachments?: AttachmentData[]
  conversationId?: string | null
  via: 'form' | 'curtis'
  classified?: Classified | null
}): Promise<FileResult> {
  const details = input.details.trim().slice(0, 6000)
  if (!details) return { ok: false, error: 'Say what happened or what you need first.' }
  const firstLine = (input.title?.trim() || details.split('\n')[0].trim()).replace(/\s+/g, ' ')
  const label = String(input.from.label ?? '').split(' › ').pop() || 'Admin'
  const subject = `${label}: ${firstLine.length > 110 ? `${firstLine.slice(0, 109)}…` : firstLine}`
  const attachments = input.attachments ?? []
  const lines = filedFromLines(input.actor, input.from, input.via)
  if (attachments.length) lines.push(`Attached: ${attachments.map((a) => describeAttachment(a)).join('; ')}`)

  const ticket = await createTicket({
    kind: input.type,
    subject,
    body: `${details}\n\n———\n${lines.join('\n')}`,
    author: { type: 'staff', name: input.actor.name, email: input.actor.email },
    staffEmail: input.actor.email.toLowerCase(),
    contact: { name: input.actor.name, email: input.actor.email },
    conversationId: input.conversationId ?? null,
    priority: priorityFor(input.urgency),
    meta: {
      type: input.type,
      urgency: input.urgency,
      page: adminPath(input.from.path),
      page_label: input.from.label ?? null,
      browser: browserName(String(input.from.userAgent ?? '')),
      viewport: input.from.viewport ?? null,
      role: input.actor.role,
      via: input.via,
      ...(input.classified ? { classified: input.classified } : {}),
    },
  })
  if (!ticket) return { ok: false, error: 'The ticket didn’t save. Try again in a moment.' }

  const { linked, fallback } = await linkAttachments({ ticketId: ticket.id, conversationId: input.conversationId, attachments })
  if (fallback) {
    await createAdminClient()
      .from('support_messages')
      .insert({ ticket_id: ticket.id, author_type: 'system', author_name: 'Attachments', body: fallback })
  }
  return { ok: true, ticket, attached: fallback ? attachments.length : linked }
}

// ─── My tickets ──────────────────────────────────────────────────────────

export const MY_FILTERS = [
  { key: 'open', label: 'Open' },
  { key: 'closed', label: 'Closed' },
  { key: 'all', label: 'All' },
] as const
export type MyFilter = (typeof MY_FILTERS)[number]['key']

export interface MyTicketRow {
  id: string
  number: number
  type: ReturnType<typeof staffTypeOf>
  urgency: Urgency | null
  subject: string
  status: Ticket['status']
  unread: boolean
  createdAt: string
  updatedAt: string
  lastReplyAt: string | null
}

function toRow(t: Ticket): MyTicketRow {
  return {
    id: t.id,
    number: t.number,
    type: staffTypeOf(t),
    urgency: urgencyOf(t.priority),
    subject: cleanSubject(t.subject),
    status: t.status,
    unread: Boolean(t.staff_unread),
    createdAt: t.created_at,
    updatedAt: t.updated_at,
    lastReplyAt: t.last_reply_at,
  }
}

/** The tickets this person filed, newest first. */
export async function listMyTickets(email: string, filter: MyFilter = 'all', limit = 200): Promise<{ rows: MyTicketRow[]; counts: Record<MyFilter | 'unread', number>; missing: boolean }> {
  const { data, error } = await createAdminClient()
    .from('support_tickets')
    .select('*')
    .eq('staff_email', email.toLowerCase())
    .is('pro_user_id', null)
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error && !isMissingTable(error)) throw new Error(`support_tickets: ${error.message}`)
  const all = ((data ?? []) as Ticket[]).map(toRow)
  const open = (r: MyTicketRow) => OPEN_STATUSES.includes(r.status)
  const counts = { open: all.filter(open).length, closed: all.filter((r) => !open(r)).length, all: all.length, unread: all.filter((r) => r.unread).length }
  const rows = filter === 'open' ? all.filter(open) : filter === 'closed' ? all.filter((r) => !open(r)) : all
  // Unread first, then open, then newest.
  rows.sort((a, b) => Number(b.unread) - Number(a.unread) || Number(open(b)) - Number(open(a)) || b.createdAt.localeCompare(a.createdAt))
  return { rows, counts, missing: isMissingTable(error) }
}

/** How many of this person's tickets have something they haven't opened. 0 before migration 059. */
export async function countMyUnread(email: string): Promise<number> {
  const { count, error } = await createAdminClient()
    .from('support_tickets')
    .select('id', { count: 'exact', head: true })
    .eq('staff_email', email.toLowerCase())
    .is('pro_user_id', null)
    .eq('staff_unread', true)
  if (error && !isMissingColumn(error) && !isMissingTable(error)) console.error('[support] unread count failed', error.message)
  return error ? 0 : (count ?? 0)
}

/** Whether this person may open the ticket: they filed it, or they can open the Support inbox. */
export function canSeeTicket(ticket: Pick<Ticket, 'staff_email' | 'pro_user_id'>, viewer: { email: string; sections: readonly string[] }): boolean {
  if (viewer.sections.includes('support')) return true
  return isStaffTicket(ticket) && ticket.staff_email!.toLowerCase() === viewer.email.toLowerCase()
}

export function isFiler(ticket: Pick<Ticket, 'staff_email' | 'pro_user_id'>, email: string): boolean {
  return isStaffTicket(ticket) && ticket.staff_email!.toLowerCase() === email.toLowerCase()
}

/**
 * The person who filed it has opened it: clear the dot. Only while nothing
 * new has come in since the page read the ticket, so a reply landing
 * meanwhile stays unread.
 */
export async function markSeen(ticket: Ticket, email: string): Promise<void> {
  if (!ticket.staff_unread || !isFiler(ticket, email)) return
  await createAdminClient().from('support_tickets').update({ staff_unread: false }).eq('id', ticket.id).eq('updated_at', ticket.updated_at)
}

/**
 * The person who filed the ticket adds a comment. Like a dealer's reply, it
 * puts the ticket back in front of the developers: Waiting on them, Resolved
 * and Won't fix all go back to In progress. The owner (or the queue's
 * owners) are emailed only when SUPPORT_STAFF_EMAILS is on.
 */
export async function addFilerComment(ticket: Ticket, actor: StaffActor, body: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const text = body.trim().slice(0, 4000)
  if (!text) return { ok: false, error: 'Write something first.' }
  const db = createAdminClient()
  const { error } = await db.from('support_messages').insert({
    ticket_id: ticket.id,
    author_type: 'staff',
    author_name: actor.name,
    author_email: actor.email.toLowerCase(),
    body: text,
    internal: false,
  })
  if (error) return { ok: false, error: 'Your comment didn’t save. Try again.' }
  const now = new Date().toISOString()
  await updateTicketRow(ticket.id, { updated_at: now, last_reply_at: now })
  await db.from('support_tickets').update({ status: 'in_progress', resolved_at: null }).eq('id', ticket.id).in('status', ['waiting', 'resolved', 'wont_fix'])
  if (staffEmailsOn()) {
    const to = ticket.assignee_email ? [ticket.assignee_email] : await reviewerEmails()
    if (to.length) {
      await sendEmail({
        to,
        subject: `[Support #${ticket.number}] ${actor.name} commented: ${cleanSubject(ticket.subject)}`,
        html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5"><p>${escapeHtml(text).replace(/\n/g, '<br>')}</p><p><a href="${adminTicketUrl(ticket.id)}">Open in the admin</a></p></div>`,
      }).catch((err) => console.error('[support] comment email failed', err))
    }
  }
  return { ok: true }
}

/** The filer changes Urgent / Wishlist while the ticket is open. */
export async function setFilerUrgency(ticket: Ticket, urgency: Urgency): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!OPEN_STATUSES.includes(ticket.status)) return { ok: false, error: 'This ticket is closed. Add a comment to reopen it first.' }
  const meta = { ...(ticket.meta ?? {}), urgency }
  const { error } = await updateTicketRow(ticket.id, { priority: priorityFor(urgency), meta, updated_at: new Date().toISOString() })
  return error ? { ok: false, error: 'That didn’t save. Try again.' } : { ok: true }
}

/** The link to a ticket on the filer's side of the admin. */
export function myTicketHref(id: string): string {
  return `/portal/admin/help/${id}/`
}

export const MY_TICKETS_HREF = '/portal/admin/help/'
