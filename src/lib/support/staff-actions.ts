'use server'

import { revalidatePath } from 'next/cache'
import { getAdminSections, requirePortalAdmin } from '@/lib/portal/admin/auth'
import { clearAdminCache } from '@/lib/portal/admin/cache'
import { overLimit } from '@/lib/security/rate-limit'
import { readAttachments } from './attachments'
import { addFilerComment, canSeeTicket, createStaffTicket, isFiler, setFilerUrgency, type FiledFrom } from './staff'
import { isStaffTicketType, isUrgency } from './staff-types'
import { getTicket } from './tickets'

/**
 * Staff tickets from the admin: the "Just file a ticket" form (which needs
 * nothing from the AI, so it works when Crazy Curtis is off or over a limit),
 * and the filer's comment and urgency on their own ticket.
 */

export type FileTicketResult = { ok: true; number: number; id: string; message: string } | { ok: false; error: string }

/** Tickets one person can file in an hour, by the form and through Curtis together. */
const TICKETS_PER_HOUR = 15

function refresh() {
  clearAdminCache()
  revalidatePath('/portal/admin', 'layout')
}

export async function fileStaffTicket(input: {
  type: string
  urgency: string
  details: string
  title?: string
  from: FiledFrom
  attachments?: string[]
}): Promise<FileTicketResult> {
  const admin = await requirePortalAdmin()
  if (!isStaffTicketType(input?.type)) return { ok: false, error: 'Pick what kind of ticket this is.' }
  if (!isUrgency(input?.urgency)) return { ok: false, error: 'Pick Urgent or Wishlist.' }
  const details = String(input.details ?? '').trim()
  if (!details) return { ok: false, error: 'Say what happened or what you need first.' }
  if (await overLimit('staff-ticket', admin.email, { max: TICKETS_PER_HOUR, windowSeconds: 3600 })) {
    return { ok: false, error: 'That’s a lot of tickets in an hour. Wait a little, or message a developer directly.' }
  }
  const from = input.from ?? {}
  const result = await createStaffTicket({
    actor: admin,
    type: input.type,
    urgency: input.urgency,
    title: typeof input.title === 'string' ? input.title : null,
    details,
    from: {
      path: typeof from.path === 'string' ? from.path : null,
      label: typeof from.label === 'string' ? from.label : null,
      userAgent: typeof from.userAgent === 'string' ? from.userAgent.slice(0, 400) : null,
      viewport: typeof from.viewport === 'string' ? from.viewport : null,
      timeZone: typeof from.timeZone === 'string' ? from.timeZone : null,
    },
    attachments: readAttachments(input.attachments, admin.email),
    via: 'form',
  })
  if (!result.ok) return result
  refresh()
  return { ok: true, number: result.ticket.number, id: result.ticket.id, message: `Filed as #${result.ticket.number}` }
}

export async function commentOnMyTicket(id: string, body: string): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const admin = await requirePortalAdmin()
  const ticket = await getTicket(String(id ?? ''))
  if (!ticket || !canSeeTicket(ticket, { email: admin.email, sections: await getAdminSections() })) return { ok: false, error: 'Ticket not found' }
  if (!isFiler(ticket, admin.email)) return { ok: false, error: 'Only the person who filed this ticket can comment here. Developers reply from the Support inbox.' }
  if (await overLimit('staff-ticket-comment', admin.email, { max: 60, windowSeconds: 3600 })) return { ok: false, error: 'Too many comments in an hour. Wait a little.' }
  const result = await addFilerComment(ticket, admin, String(body ?? ''))
  if (!result.ok) return result
  refresh()
  return { ok: true, message: 'Comment added' }
}

export async function setMyTicketUrgency(id: string, urgency: string): Promise<{ ok: true; message?: string } | { ok: false; error: string }> {
  const admin = await requirePortalAdmin()
  if (!isUrgency(urgency)) return { ok: false, error: 'Pick Urgent or Wishlist.' }
  const ticket = await getTicket(String(id ?? ''))
  if (!ticket || !isFiler(ticket, admin.email)) return { ok: false, error: 'Ticket not found' }
  const result = await setFilerUrgency(ticket, urgency)
  if (!result.ok) return result
  refresh()
  return { ok: true }
}
