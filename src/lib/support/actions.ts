'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { clearAdminCache } from '@/lib/portal/admin/cache'
import { siteOrigin } from '@/lib/pro/auth'
import type { ActionResult } from '@/components/portal/admin/controls'
import { refreshSiteKnowledge } from '@/lib/ai/knowledge'
import { roleLabel } from '@/lib/portal/admin/sections'
import {
  addTicketReply,
  createTicket,
  FIX_TYPES,
  getTicket,
  isMissingColumn,
  notifyResolved,
  PRIORITIES,
  statusPatch,
  TICKET_CAUSES,
  TICKET_STATUSES,
  without059,
  type TicketStatus,
} from './tickets'

/** Admin actions for the Support inbox and AI review pages. */

function done(message?: string): ActionResult {
  clearAdminCache()
  revalidatePath('/portal/admin', 'layout')
  return { ok: true, message }
}

/**
 * Changes a ticket's status from the admin's ticket page. `shown` is the status and last reply the
 * page showed: a dealer's reply or another staff member's change since then refuses the change
 * (Reload) instead of burying the reply, and only the change that actually lands emails the dealer.
 */
export async function setTicketStatus(id: string, shown: { status: string; lastReplyAt: string | null }, status: string): Promise<ActionResult> {
  await requirePortalAdmin('support')
  if (!TICKET_STATUSES.some((s) => s.key === status)) return { ok: false, error: 'Unknown status' }
  const ticket = await getTicket(id)
  if (!ticket) return { ok: false, error: 'Ticket not found' }
  const stale = 'This ticket changed since you opened it (a reply or another change came in). Reload and try again.'
  const sameReply = (a: string | null, b: string | null) => (a === null || b === null ? a === b : Date.parse(a) === Date.parse(b))
  if (ticket.status !== shown?.status || !sameReply(ticket.last_reply_at, shown?.lastReplyAt ?? null)) return { ok: false, error: stale }
  if (ticket.status === status) return done()
  // Only from the status read here, in case a reply or a change lands between this read and the write.
  const write = (patch: Record<string, unknown>) => {
    const update = createAdminClient().from('support_tickets').update(patch).eq('id', id).eq('status', ticket.status)
    return (ticket.last_reply_at ? update.eq('last_reply_at', ticket.last_reply_at) : update.is('last_reply_at', null)).select('id')
  }
  const patch = statusPatch(status as TicketStatus, ticket)
  let { data, error } = await write(patch)
  // Before migration 059 there's no staff_unread column: save the status without it.
  if (error && isMissingColumn(error)) ({ data, error } = await write(without059(patch)))
  if (error) return { ok: false, error: 'Could not save' }
  if (!data?.length) return { ok: false, error: stale }
  if (status === 'resolved') await notifyResolved(ticket, ticket.resolution)
  return done()
}

const FIELDS = {
  cause: TICKET_CAUSES.map((c) => c.key),
  fix_type: FIX_TYPES.map((f) => f.key),
  priority: PRIORITIES.map((p) => p.key),
} as const

export async function setTicketField(id: string, field: 'cause' | 'fix_type' | 'priority', value: string): Promise<ActionResult> {
  await requirePortalAdmin('support')
  if (!(FIELDS[field] as readonly string[]).includes(value)) return { ok: false, error: 'Unknown value' }
  const { error } = await createAdminClient()
    .from('support_tickets')
    .update({ [field]: value || null, updated_at: new Date().toISOString() })
    .eq('id', id)
  if (error) return { ok: false, error: 'Could not save' }
  return done()
}

export async function assignTicket(id: string, email: string): Promise<ActionResult> {
  await requirePortalAdmin('support')
  const { error } = await createAdminClient()
    .from('support_tickets')
    .update({ assignee_email: email || null, updated_at: new Date().toISOString() })
    .eq('id', id)
  if (error) return { ok: false, error: 'Could not save' }
  return done()
}

export async function replyToTicket(id: string, body: string, internal: boolean): Promise<ActionResult> {
  const admin = await requirePortalAdmin('support')
  const text = body.trim()
  if (!text) return { ok: false, error: 'Write something first' }
  const ticket = await getTicket(id)
  if (!ticket) return { ok: false, error: 'Ticket not found' }
  if (!internal && !ticket.pro_user_id && !ticket.contact_email) {
    return { ok: false, error: 'No email on this ticket to reply to. Add an internal note instead.' }
  }
  try {
    await addTicketReply(ticket, { authorType: 'staff', name: admin.name, email: admin.email, body: text, internal })
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Could not send' }
  }
  if (!ticket.assignee_email) await createAdminClient().from('support_tickets').update({ assignee_email: admin.email }).eq('id', id)
  return done(internal ? 'Note added' : 'Reply sent')
}

export async function saveResolution(id: string, resolution: string): Promise<ActionResult> {
  await requirePortalAdmin('support')
  const { error } = await createAdminClient()
    .from('support_tickets')
    .update({ resolution: resolution.trim() || null, updated_at: new Date().toISOString() })
    .eq('id', id)
  if (error) return { ok: false, error: 'Could not save' }
  return done('Saved')
}

// ─── Test cases ──────────────────────────────────────────────────────────

export async function saveEvalCase(ticketId: string | null, input: {
  assistant: string
  question: string
  facts: string
  behavior: string
  notes?: string
}): Promise<ActionResult> {
  const admin = await requirePortalAdmin(['support', 'ai_review'])
  if (!['customer', 'dealer', 'staff'].includes(input.assistant)) return { ok: false, error: 'Pick an assistant' }
  if (!['answer', 'decline', 'handoff', 'tool'].includes(input.behavior)) return { ok: false, error: 'Pick the expected behavior' }
  const question = input.question.trim()
  if (!question) return { ok: false, error: 'Add the question' }
  const facts = input.facts.split('\n').map((f) => f.trim()).filter(Boolean)
  const { error } = await createAdminClient().from('ai_eval_cases').insert({
    assistant: input.assistant,
    question: question.slice(0, 2000),
    expected_facts: facts.slice(0, 20),
    expected_behavior: input.behavior,
    notes: input.notes?.trim() || null,
    origin_ticket_id: ticketId || null,
    created_by: admin.email,
  })
  if (error) return { ok: false, error: 'Could not save' }
  return done('Test case saved')
}

export async function setEvalCaseActive(id: string, active: boolean): Promise<ActionResult> {
  await requirePortalAdmin('ai_review')
  const { error } = await createAdminClient().from('ai_eval_cases').update({ active }).eq('id', id)
  if (error) return { ok: false, error: 'Could not save' }
  return done()
}

// ─── Knowledge ───────────────────────────────────────────────────────────

export async function addKnowledgeNote(ticketId: string | null, input: { title: string; body: string; audience: string }): Promise<ActionResult> {
  const admin = await requirePortalAdmin(['support', 'ai_review'])
  const title = input.title.trim()
  const body = input.body.trim()
  if (!title || !body) return { ok: false, error: 'Add a title and the facts' }
  const { error } = await createAdminClient().from('ai_knowledge').insert({
    source: 'note',
    audience: input.audience === 'dealer' ? 'dealer' : 'all',
    title: title.slice(0, 200),
    body: body.slice(0, 8000),
    created_by: admin.email,
  })
  if (error) return { ok: false, error: 'Could not save' }
  if (ticketId) {
    await createAdminClient()
      .from('support_tickets')
      .update({ fix_type: 'knowledge', updated_at: new Date().toISOString() })
      .eq('id', ticketId)
      .is('fix_type', null)
  }
  return done('Knowledge added. The assistants use it from the next question.')
}

export async function updateKnowledgeNote(id: string, input: { title: string; body: string; audience: string }): Promise<ActionResult> {
  await requirePortalAdmin('ai_review')
  const { error } = await createAdminClient()
    .from('ai_knowledge')
    .update({
      title: input.title.trim().slice(0, 200),
      body: input.body.trim().slice(0, 8000),
      audience: input.audience === 'dealer' ? 'dealer' : 'all',
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .eq('source', 'note')
  if (error) return { ok: false, error: 'Could not save' }
  return done('Saved')
}

export async function setKnowledgeNoteActive(id: string, active: boolean): Promise<ActionResult> {
  await requirePortalAdmin('ai_review')
  const { error } = await createAdminClient().from('ai_knowledge').update({ active, updated_at: new Date().toISOString() }).eq('id', id).eq('source', 'note')
  if (error) return { ok: false, error: 'Could not save' }
  return done(active ? 'Switched on' : 'Switched off')
}

export async function refreshKnowledge(): Promise<ActionResult> {
  await requirePortalAdmin('ai_review')
  try {
    const r = await refreshSiteKnowledge(siteOrigin())
    if (!r.chunks) return { ok: false, error: `No pages could be read. ${r.failed.slice(0, 3).join('; ')}` }
    return done(`Read ${r.pages} pages into ${r.chunks} chunks${r.failed.length ? ` · ${r.failed.length} skipped` : ''}`)
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Refresh failed' }
  }
}

// ─── Staff feedback (from the Assistant page) ────────────────────────────

export async function sendStaffFeedback(kind: string, subject: string, body: string): Promise<ActionResult> {
  const admin = await requirePortalAdmin('assistant')
  const text = body.trim()
  if (!text) return { ok: false, error: 'Write a few words first' }
  const ticket = await createTicket({
    kind: kind === 'feature_request' ? 'feature_request' : 'general_feedback',
    subject: subject.trim().slice(0, 150) || text.split('\n')[0].slice(0, 100),
    body: text.slice(0, 4000),
    author: { type: 'staff', name: admin.name, email: admin.email },
    staffEmail: admin.email,
    contact: { name: admin.name, email: admin.email },
  })
  if (!ticket) return { ok: false, error: 'Could not send' }
  return done(`Sent as #${ticket.number}. Thanks!`)
}

// ─── Feedback button (bottom-right of every admin page) ──────────────────

export interface PageFeedback {
  message: string
  /** Path and query of the admin page they were on. */
  path: string
  /** Where that page sits in the sidebar, e.g. "Sales › Orders". */
  pageLabel: string
  timeZone: string
  /** Browser window, e.g. "1536×864". */
  viewport: string
  userAgent: string
}

function browserName(ua: string): string {
  const browser =
    /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Unknown browser'
  const os =
    /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'unknown OS'
  return `${browser} on ${os}`
}

function sentAt(timeZone: string): string {
  const opts: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }
  try {
    return `${new Date().toLocaleString('en-US', { ...opts, timeZone })} (${timeZone})`
  } catch {
    return `${new Date().toLocaleString('en-US', { ...opts, timeZone: 'America/Denver' })} (Mountain)`
  }
}

/**
 * Feedback from the floating button. Any signed-in admin or staff member can
 * send it, whatever their sections. It lands in the Support inbox as
 * Feedback (which emails the queue owners) with the page, time, sender and
 * browser underneath, and replies go back to the sender by email.
 */
export async function sendPageFeedback(input: PageFeedback): Promise<ActionResult & { number?: number }> {
  const admin = await requirePortalAdmin()
  const text = String(input.message ?? '').trim()
  if (!text) return { ok: false, error: 'Write a few words first' }
  const path = String(input.path ?? '').startsWith('/portal/admin') ? String(input.path).slice(0, 500) : '/portal/admin/'
  const pageLabel = String(input.pageLabel ?? '').slice(0, 80) || 'Admin'
  const details = [
    `Page: ${pageLabel} · ${siteOrigin()}${path}`,
    `Sent: ${sentAt(String(input.timeZone ?? '').slice(0, 60) || 'America/Denver')}`,
    `From: ${admin.name} <${admin.email}> · ${roleLabel(admin.role)}`,
    `Browser: ${browserName(String(input.userAgent ?? ''))} · window ${String(input.viewport ?? '').slice(0, 20) || 'unknown'}`,
  ]
  const firstLine = text.split('\n')[0].trim()
  const ticket = await createTicket({
    kind: 'general_feedback',
    subject: `${pageLabel.split(' › ').pop()}: ${firstLine.length > 90 ? `${firstLine.slice(0, 89)}…` : firstLine}`,
    body: `${text.slice(0, 4000)}\n\n———\n${details.join('\n')}`,
    author: { type: 'staff', name: admin.name, email: admin.email },
    staffEmail: admin.email,
    contact: { name: admin.name, email: admin.email },
  })
  if (!ticket) return { ok: false, error: 'Could not send. Try again in a moment.' }
  clearAdminCache()
  revalidatePath('/portal/admin/support')
  return { ok: true, message: `Sent as #${ticket.number}`, number: ticket.number }
}
