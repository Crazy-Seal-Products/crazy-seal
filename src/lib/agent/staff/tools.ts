import { createAdminClient } from '@/lib/supabase/admin'
import { staffTools } from '@/lib/ai/tools'
import { classifyTicket, CLASSIFY_CONFIDENCE } from '@/lib/ai/decisions/tasks'
import { getOrderDetail } from '@/lib/portal/admin/details'
import { getLeads } from '@/lib/portal/admin/leads'
import { getRepRoster, repForAdmin } from '@/lib/portal/admin/reps'
import { listAdminContractors } from '@/lib/contractors/data'
import { placeLabel } from '@/lib/contractors/types'
import { getQuote, listAdminQuotes } from '@/lib/quotes/data'
import { repSeesQuote } from '@/lib/quotes/types'
import { resendQuoteLink } from '@/lib/quotes/admin-actions'
import { certificateOpens, reviewIsOn } from '@/lib/warranty/review'
import { setTicketStatus } from '@/lib/support/actions'
import { listTickets } from '@/lib/support/admin'
import { readAttachments } from '@/lib/support/attachments'
import { addFilerComment, createStaffTicket, isFiler, listMyTickets, myTicketHref, setFilerUrgency } from '@/lib/support/staff'
import { cleanSubject, isStaffTicketType, isUrgency, MAX_ATTACHMENTS, STAFF_TICKET_TYPES, STATUS_FOR_FILER, staffTypeLabel, staffTypeOf, URGENCIES, urgencyOf, type StaffTicketType, type Urgency } from '@/lib/support/staff-types'
import { getTicketMessages, OPEN_STATUSES, statusLabel, TICKET_STATUSES, type Ticket } from '@/lib/support/tickets'
import { overLimit } from '@/lib/security/rate-limit'
import { durationLabel } from '@/lib/support/attachment-types'
import { fromChatTool } from '../adopt'
import { everyone, inSections, type Actor, type AgentTool, type ExecuteResult, type Proposal } from '../types'
import { searchGuide } from './guide'

/**
 * Crazy Curtis's tools for staff (docs/agents/architecture.md, section 6).
 * Every one wraps a function the admin's own pages use, and is open to the
 * sections those pages need. Writes only propose; the person confirms.
 */

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const money = (n: number | null | undefined) => (n == null ? null : `$${Number(n).toFixed(2)}`)

function needQuery(raw: Record<string, unknown>): { query: string } | string {
  const query = str(raw.query, 100)
  return query.length >= 2 ? { query } : 'Give a search term of at least 2 characters.'
}

const QUERY_PARAM = { type: 'object' as const, properties: { query: { type: 'string', description: 'A name, email, phone or number' } }, required: ['query'] }

// ─── Help ────────────────────────────────────────────────────────────────

const backofficeHelp: AgentTool<{ question: string }> = {
  name: 'backoffice_help',
  description:
    'The back-office guide: what each admin page is for, how to do everyday jobs there, and every “?” help note on every page (what a number, column, button or word means). Use it for every “how do I…” and “what does … mean” question about the admin before answering. The page they’re on counts first. It also says when the person’s role can’t open a page.',
  family: 'help',
  risk: 'read',
  parameters: { type: 'object', properties: { question: { type: 'string', description: 'The question in a few words, e.g. "resend a quote link"' } }, required: ['question'] },
  parse: (raw) => (str(raw.question, 300) ? { question: str(raw.question, 300) } : 'Say what to look up.'),
  allowed: everyone,
  run: async (actor, input, ctx) => searchGuide(input.question, { sections: actor.sections, currentPath: ctx.page.path }),
  label: 'Checking the back-office guide…',
}

// ─── Lookups (the staff Assistant's, reused as they are) ─────────────────

const legacy = Object.fromEntries(staffTools().map((t) => [t.name, t]))
const searchKnowledge = fromChatTool(legacy.search_knowledge, { family: 'help', allowed: everyone, label: 'Searching Crazy Seal’s product info…' })
const findCustomers = fromChatTool(legacy.find_customers, { family: 'lookup', allowed: inSections('customers'), label: 'Searching customers…' })
const findOrders = fromChatTool(legacy.find_orders, { family: 'lookup', allowed: inSections('orders'), label: 'Searching orders…' })
const findWarranties = fromChatTool(legacy.find_warranties, { family: 'lookup', allowed: inSections('warranties'), label: 'Searching warranties…' })

const getOrder: AgentTool<{ order: string }> = {
  name: 'get_order',
  description: 'One order in full: items, payment, shipping status, each shipment’s carrier and tracking number, and the address city. Give the order number (e.g. 12345 or #12345).',
  family: 'lookup',
  risk: 'read',
  parameters: { type: 'object', properties: { order: { type: 'string', description: 'Order number, e.g. "#12345"' } }, required: ['order'] },
  parse: (raw) => {
    const order = str(raw.order, 40).replace(/^#/, '')
    return /^\d{1,12}$/.test(order) ? { order } : 'Give the order number, e.g. 12345.'
  },
  allowed: inSections('orders'),
  run: async (_actor, { order }) => {
    const { data } = await createAdminClient().from('shopify_orders').select('legacy_resource_id').eq('name', `#${order}`).is('deleted_at', null).limit(1).maybeSingle()
    const legacyId = (data?.legacy_resource_id as string | null) ?? null
    const detail = legacyId ? await getOrderDetail(legacyId) : null
    if (!detail) return `No order #${order} in the store copy. It may be newer than the last sync, or the number may be wrong.`
    const r = detail.row
    const fulfillments = ((r.payload as { fulfillments?: { status?: string; displayStatus?: string; createdAt?: string; deliveredAt?: string; trackingInfo?: { company?: string; number?: string; url?: string }[] }[] })?.fulfillments ?? []).map((f) => ({
      status: f.displayStatus ?? f.status ?? null,
      shipped: f.createdAt?.slice(0, 10) ?? null,
      delivered: f.deliveredAt?.slice(0, 10) ?? null,
      tracking: (f.trackingInfo ?? []).map((t) => ({ carrier: t.company ?? null, number: t.number ?? null, url: t.url ?? null })),
    }))
    return JSON.stringify({
      order: r.name,
      placed: r.processed_at?.slice(0, 10) ?? null,
      customer: r.customer_display_name,
      email: r.email,
      payment: r.financial_status,
      shipping: r.cancelled_at ? 'CANCELLED' : (r.fulfillment_status ?? 'UNFULFILLED'),
      total: money(r.current_total_price ?? r.total_price),
      refunded: r.total_refunded ? money(r.total_refunded) : null,
      items: detail.items.map((i) => `${i.quantity ?? 0} × ${i.title}${i.variant_title ? ` (${i.variant_title})` : ''}`),
      ship_to: r.shipping_address ? [r.shipping_address.city, r.shipping_address.provinceCode ?? r.shipping_address.province].filter(Boolean).join(', ') : null,
      shipments: fulfillments,
      admin_link: `/portal/admin/orders/${r.legacy_resource_id}/`,
    })
  },
  label: 'Opening the order…',
}

const findQuotes: AgentTool<{ query: string }> = {
  name: 'find_quotes',
  description: 'Find price quotes by quote number, buyer name, email, company or phone. Returns up to 10, newest first, with status, total and when the price expires. Sales reps only see their own quotes and unassigned website quotes.',
  family: 'lookup',
  risk: 'read',
  parameters: QUERY_PARAM,
  parse: needQuery,
  allowed: inSections('quotes'),
  run: async (actor, { query }) => {
    const repId = actor.role === 'sales_rep' ? (repForAdmin(actor, await getRepRoster())?.id ?? null) : undefined
    const { rows } = await listAdminQuotes({ status: 'all', audience: 'all', q: query, page: 1, repId })
    const list = rows.slice(0, 10).map((q) => ({
      quote_id: q.id,
      number: q.number,
      buyer: q.name,
      email: q.email,
      company: q.company,
      status: q.status,
      total: money(q.total),
      price_expires: q.expires_at?.slice(0, 16) ?? null,
      created: q.created_at?.slice(0, 10) ?? null,
      admin_link: `/portal/admin/quotes/${q.id}/`,
    }))
    return list.length ? JSON.stringify(list) : `No quotes match "${query}"${repId !== undefined ? ' among the quotes this rep can see' : ''}.`
  },
  label: 'Searching quotes…',
}

const findLeads: AgentTool<{ query: string }> = {
  name: 'find_leads',
  description: 'Find website leads (quote requests, dealer inquiries, contact messages) by name, email, phone, company, place or words in their message. Up to 10, newest first.',
  family: 'lookup',
  risk: 'read',
  parameters: QUERY_PARAM,
  parse: needQuery,
  allowed: inSections('leads'),
  run: async (_actor, { query }) => {
    const { rows } = await getLeads({ type: 'all', status: 'all', q: query, page: 1 })
    const list = rows.slice(0, 10).map((l) => ({
      name: l.name,
      company: l.company,
      email: l.email,
      phone: l.phone,
      type: l.type,
      status: l.status,
      interest: l.interest,
      place: l.location,
      owner: l.owner?.name ?? null,
      created: l.createdAt.slice(0, 10),
      admin_link: `/portal/admin/leads/${l.id}/`,
    }))
    return list.length ? JSON.stringify(list) : `No leads match "${query}".`
  },
  label: 'Searching leads…',
}

const findContractors: AgentTool<{ query: string }> = {
  name: 'find_contractors',
  description: 'Find contractors and dealers by company or contact name, email, phone, city or state. Up to 10.',
  family: 'lookup',
  risk: 'read',
  parameters: QUERY_PARAM,
  parse: needQuery,
  allowed: inSections('contractors'),
  run: async (_actor, { query }) => {
    const q = query.toLowerCase()
    const digits = q.replace(/\D/g, '')
    const all = await listAdminContractors()
    const hits = all
      .filter((c) => [c.name, c.contact, c.company, c.email, c.city, c.state].some((v) => v?.toLowerCase().includes(q)) || (digits.length >= 4 && (c.phone ?? '').replace(/\D/g, '').includes(digits)))
      .slice(0, 10)
      .map((c) => ({ name: c.name, contact: c.contact, email: c.email, phone: c.phone, place: placeLabel(c), listed: c.isListed, admin_link: `/portal/admin/dealers/contractors/${c.id}/` }))
    return hits.length ? JSON.stringify(hits) : `No contractors match "${query}".`
  },
  label: 'Searching contractors…',
}

// ─── Tickets ─────────────────────────────────────────────────────────────

const TICKET_PARAM = { type: 'number', description: 'The ticket number, e.g. 104' }

async function ticketByNumber(n: number): Promise<Ticket | null> {
  const { data } = await createAdminClient().from('support_tickets').select('*').eq('number', n).maybeSingle()
  return (data as Ticket | null) ?? null
}

function needNumber(v: unknown): number | string {
  const n = Number(String(v ?? '').replace(/^#/, ''))
  return Number.isInteger(n) && n > 0 ? n : 'Give the ticket number, e.g. 104.'
}

/** Your own ticket, or (with the Support inbox) any ticket. */
async function ticketScope(actor: Actor, number: number, opts: { filerOnly?: boolean } = {}): Promise<true | string> {
  const t = await ticketByNumber(number)
  if (!t) return `There’s no ticket #${number}.`
  if (isFiler(t, actor.email)) return true
  if (!opts.filerOnly && actor.sections.includes('support')) return true
  return opts.filerOnly && actor.sections.includes('support') ? `Ticket #${number} isn’t yours. Reply to it from the Support inbox.` : `Ticket #${number} isn’t one of yours, so I can’t show it.`
}

const myTickets: AgentTool<Record<string, never>> = {
  name: 'my_tickets',
  description: 'The tickets this person filed: number, type, urgency, status and last update. Open ones first.',
  family: 'tickets',
  risk: 'read',
  parameters: { type: 'object', properties: {} },
  parse: () => ({}),
  allowed: everyone,
  run: async (actor) => {
    const { rows } = await listMyTickets(actor.email, 'all', 30)
    if (!rows.length) return 'This person hasn’t filed any tickets yet.'
    return JSON.stringify(
      rows.map((r) => ({ number: r.number, type: staffTypeLabel(r.type), urgency: r.urgency, status: STATUS_FOR_FILER[r.status]?.label ?? r.status, subject: r.subject, updated: r.updatedAt.slice(0, 16), has_news: r.unread, link: myTicketHref(r.id) })),
    )
  },
  label: 'Checking your tickets…',
}

const getTicketTool: AgentTool<{ number: number }> = {
  name: 'get_ticket',
  description: 'One ticket: its status, type, urgency, and the replies on it (oldest first). Only the person’s own tickets (developers: any).',
  family: 'tickets',
  risk: 'read',
  parameters: { type: 'object', properties: { number: TICKET_PARAM }, required: ['number'] },
  parse: (raw) => {
    const n = needNumber(raw.number)
    return typeof n === 'string' ? n : { number: n }
  },
  allowed: everyone,
  scope: (actor, { number }) => ticketScope(actor, number),
  run: async (_actor, { number }) => {
    const t = (await ticketByNumber(number))!
    const messages = await getTicketMessages(t.id, false)
    return JSON.stringify({
      number: t.number,
      subject: cleanSubject(t.subject),
      type: staffTypeLabel(staffTypeOf(t)),
      urgency: urgencyOf(t.priority),
      status: STATUS_FOR_FILER[t.status]?.label ?? statusLabel(t.status),
      filed: t.created_at.slice(0, 16),
      messages: messages.slice(-10).map((m) => ({ from: m.author_type === 'staff' ? m.author_name : m.author_type, at: m.created_at.slice(0, 16), text: m.body.slice(0, 600) })),
      link: myTicketHref(t.id),
    })
  },
  label: 'Opening the ticket…',
}

const findTickets: AgentTool<{ query: string }> = {
  name: 'find_tickets',
  description: 'Developers: search every open ticket in the Support inbox by subject or number.',
  family: 'tickets',
  risk: 'read',
  parameters: QUERY_PARAM,
  parse: (raw) => ({ query: str(raw.query, 100) }),
  allowed: inSections('support'),
  run: async (actor, { query }) => {
    const { rows } = await listTickets({ queue: 'all', status: 'open', q: query || undefined, page: 1, me: actor.email })
    return rows.length
      ? JSON.stringify(rows.slice(0, 15).map((t) => ({ number: t.number, kind: t.kind, priority: t.priority, status: statusLabel(t.status), subject: t.subject, from: t.staff_email ?? t.contact_email, admin_link: `/portal/admin/support/${t.id}/` })))
      : 'No open tickets match.'
  },
  label: 'Searching the Support inbox…',
}

// ─── Filing a ticket ─────────────────────────────────────────────────────

interface FileInput extends Record<string, unknown> {
  title: string
  details: string
  kind: StaffTicketType | null
  urgency: Urgency | null
  attachments: string[]
  page: { path: string; label: string } | null
  browser: { userAgent: string; viewport: string; timeZone: string } | null
  classified: Record<string, unknown> | null
}

const fileTicket: AgentTool<FileInput> = {
  name: 'file_ticket',
  description:
    'File a ticket for the developers: a bug, something not working for the person, or a feature request. Use it when the person reports a problem or an idea and wants it fixed or looked at, or asks for a person. Write a clear title and the details a developer needs (what happened, what they expected, which page or record). The kind and urgency are worked out and shown to the person on a card to confirm; you may suggest them. The page, browser, and any screenshots or videos the person attached are added automatically.',
  family: 'tickets',
  risk: 'write',
  parameters: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'One line, e.g. "Send on a quote does nothing"' },
      details: { type: 'string', description: 'What happened, what they expected, steps, order or quote numbers' },
      kind: { type: 'string', enum: STAFF_TICKET_TYPES.map((t) => t.key), description: 'Your guess: bug, staff_support or feature_request' },
      urgency: { type: 'string', enum: URGENCIES.map((u) => u.key), description: 'Your guess: urgent or wishlist' },
    },
    required: ['title', 'details'],
  },
  parse: (raw) => {
    const title = str(raw.title, 140)
    const details = str(raw.details, 6000)
    if (!title || !details) return 'A ticket needs a title and details.'
    const page = raw.page && typeof raw.page === 'object' ? (raw.page as { path?: unknown; label?: unknown }) : null
    const browser = raw.browser && typeof raw.browser === 'object' ? (raw.browser as Record<string, unknown>) : null
    return {
      title,
      details,
      kind: isStaffTicketType(raw.kind) ? raw.kind : null,
      urgency: isUrgency(raw.urgency) ? raw.urgency : null,
      attachments: Array.isArray(raw.attachments) ? raw.attachments.filter((h): h is string => typeof h === 'string').slice(0, 20) : [],
      page: page ? { path: str(page.path, 500), label: str(page.label, 80) } : null,
      browser: browser ? { userAgent: str(browser.userAgent, 400), viewport: str(browser.viewport, 20), timeZone: str(browser.timeZone, 60) } : null,
      classified: raw.classified && typeof raw.classified === 'object' ? (raw.classified as Record<string, unknown>) : null,
    }
  },
  allowed: everyone,
  // The card's kind, urgency and attachments can change before Filing (attachments added after the card showed up).
  editable: ['kind', 'urgency', 'attachments', 'removedAttachments'],
  // Pictures and videos sent with Confirm are added to the ones saved with the card, never
  // instead of them: after a reload the tray is empty, and the card still says "Attached". Ones
  // the person took out of the tray since are left off. The tray's own come first, so the cap
  // never drops one the person can see.
  mergeEdits: (saved, changes) => {
    const handles = (v: unknown) => (Array.isArray(v) ? v.filter((h): h is string => typeof h === 'string') : [])
    const removed = new Set(handles(changes.removedAttachments))
    const attachments = [...new Set([...handles(changes.attachments), ...handles(saved.attachments)])].filter((h) => !removed.has(h)).slice(0, MAX_ATTACHMENTS)
    const merged: Record<string, unknown> = { ...saved, ...changes, attachments }
    delete merged.removedAttachments
    return merged
  },
  propose: async (actor, input, ctx): Promise<Proposal> => {
    // Only what the server knows goes on the ticket: this person's own uploads, this page, this browser.
    const attachments = readAttachments(ctx.attachments, actor.email)
    const shot = attachments.find((a) => a.kind === 'screenshot')
    const video = attachments.find((a) => a.kind === 'video')
    const c = await classifyTicket(
      {
        text: `${input.title}\n\n${input.details}`,
        screenshot: shot ? { url: shot.url, mimeType: shot.mime } : null,
        video: video ? { url: video.url, mimeType: video.mime, bytes: video.bytes, describe: `A ${durationLabel(video.durationMs)} ${video.source === 'screen' ? 'screen recording' : 'video'}` } : null,
      },
      { kind: input.kind ?? 'staff_support', urgency: input.urgency ?? 'wishlist' },
      { timeoutMs: ctx.limits.decisionTimeoutMs, log: ctx.logDecision },
    )
    const sure = (n: number | null) => n !== null && n >= CLASSIFY_CONFIDENCE
    return {
      title: 'File this ticket?',
      lines: [
        { label: 'Title', value: input.title },
        { label: 'Details', value: input.details.length > 300 ? `${input.details.slice(0, 299)}…` : input.details },
        { label: 'Page', value: ctx.page.label || ctx.page.path },
        ...(attachments.length ? [{ label: 'Attached', value: attachments.map((a) => (a.kind === 'screenshot' ? 'screenshot' : `video ${durationLabel(a.durationMs)}`)).join(', ') }] : []),
      ],
      fields: [
        {
          name: 'kind',
          label: 'Type',
          options: STAFF_TICKET_TYPES.map((t) => ({ key: t.key, label: t.label })),
          value: c.kind,
          confidence: c.kindConfidence,
          help: sure(c.kindConfidence) ? undefined : 'Not sure about this one. Pick the right type.',
        },
        {
          name: 'urgency',
          label: 'How soon',
          options: URGENCIES.map((u) => ({ key: u.key, label: u.label })),
          value: c.urgency,
          confidence: c.urgencyConfidence,
          help: sure(c.urgencyConfidence) ? undefined : 'Urgent: it stops your work or affects customers now. Wishlist: it can wait.',
        },
      ],
      confirmLabel: 'File ticket',
      note: 'It goes to the developers. You’ll see it, and every reply, under Support › My tickets.',
      action: `File a ticket for the developers titled “${input.title}”`,
      input: {
        ...input,
        kind: c.kind,
        urgency: c.urgency,
        // The handles that are this person's own (each checked again when the ticket is filed).
        attachments: ctx.attachments.filter((h) => readAttachments([h], actor.email).length > 0).slice(0, MAX_ATTACHMENTS),
        page: ctx.page,
        browser: ctx.browser,
        classified: { type: c.kind, typeConfidence: c.kindConfidence, urgency: c.urgency, urgencyConfidence: c.urgencyConfidence, provider: c.provider, model: c.model, decided: c.decided },
      },
    }
  },
  execute: async (actor, input, ctx): Promise<ExecuteResult> => {
    if (!input.kind || !input.urgency) return { ok: false, error: 'Pick the type and how soon.' }
    if (await overLimit('staff-ticket', actor.email, { max: 15, windowSeconds: 3600 })) return { ok: false, error: 'That’s a lot of tickets in an hour. Wait a little, or message a developer directly.' }
    const suggested = input.classified as { type?: string; urgency?: string } | null
    const result = await createStaffTicket({
      actor,
      type: input.kind,
      urgency: input.urgency,
      title: input.title,
      details: input.details,
      from: { path: input.page?.path, label: input.page?.label, userAgent: input.browser?.userAgent, viewport: input.browser?.viewport, timeZone: input.browser?.timeZone },
      attachments: readAttachments(input.attachments, actor.email),
      conversationId: ctx.conversationId,
      via: 'curtis',
      classified: suggested
        ? {
            type: (suggested.type as StaffTicketType) ?? input.kind,
            typeConfidence: (input.classified?.typeConfidence as number | null) ?? null,
            urgency: (suggested.urgency as Urgency) ?? input.urgency,
            urgencyConfidence: (input.classified?.urgencyConfidence as number | null) ?? null,
            provider: (input.classified?.provider as string | null) ?? null,
            model: (input.classified?.model as string | null) ?? null,
            changed: suggested.type !== input.kind || suggested.urgency !== input.urgency,
          }
        : null,
    })
    if (!result.ok) return result
    const t = result.ticket
    return {
      ok: true,
      message: `Filed ticket #${t.number} (${staffTypeLabel(input.kind)}, ${input.urgency === 'urgent' ? 'Urgent' : 'Wishlist'})${result.attached ? ` with ${result.attached} attachment${result.attached === 1 ? '' : 's'}` : ''}.`,
      link: { href: myTicketHref(t.id), label: `Open #${t.number}` },
      data: { number: t.number, id: t.id },
    }
  },
  label: 'Getting the ticket ready…',
}

const commentOnTicket: AgentTool<{ number: number; comment: string }> = {
  name: 'comment_on_ticket',
  description: 'Add a comment to one of the person’s own tickets (more detail, or an answer to a developer’s question). A closed ticket reopens.',
  family: 'tickets',
  risk: 'write',
  parameters: { type: 'object', properties: { number: TICKET_PARAM, comment: { type: 'string' } }, required: ['number', 'comment'] },
  parse: (raw) => {
    const n = needNumber(raw.number)
    if (typeof n === 'string') return n
    const comment = str(raw.comment, 4000)
    return comment ? { number: n, comment } : 'Write the comment.'
  },
  allowed: everyone,
  scope: (actor, { number }) => ticketScope(actor, number, { filerOnly: true }),
  propose: async (_actor, input) => {
    const t = (await ticketByNumber(input.number))!
    const closed = !OPEN_STATUSES.includes(t.status)
    return {
      title: `Add this comment to #${t.number}?`,
      lines: [
        { label: 'Ticket', value: `#${t.number} ${cleanSubject(t.subject)}` },
        { label: 'Comment', value: input.comment },
      ],
      confirmLabel: 'Add comment',
      note: closed ? 'This ticket is closed. Adding a comment opens it again.' : undefined,
      action: `Add a comment to ticket #${t.number}`,
      input,
    }
  },
  execute: async (actor, input) => {
    const t = await ticketByNumber(input.number)
    if (!t || !isFiler(t, actor.email)) return { ok: false, error: 'That ticket isn’t yours.' }
    const r = await addFilerComment(t, actor, input.comment)
    return r.ok ? { ok: true, message: `Added your comment to #${t.number}.`, link: { href: myTicketHref(t.id), label: `Open #${t.number}` } } : r
  },
  label: 'Getting the comment ready…',
}

const setUrgency: AgentTool<{ number: number; urgency: Urgency }> = {
  name: 'set_ticket_urgency',
  description: 'Change one of the person’s own open tickets to Urgent or Wishlist.',
  family: 'tickets',
  risk: 'write',
  parameters: { type: 'object', properties: { number: TICKET_PARAM, urgency: { type: 'string', enum: URGENCIES.map((u) => u.key) } }, required: ['number', 'urgency'] },
  parse: (raw) => {
    const n = needNumber(raw.number)
    if (typeof n === 'string') return n
    return isUrgency(raw.urgency) ? { number: n, urgency: raw.urgency } : 'Say urgent or wishlist.'
  },
  allowed: everyone,
  scope: (actor, { number }) => ticketScope(actor, number, { filerOnly: true }),
  propose: async (_actor, input) => {
    const t = (await ticketByNumber(input.number))!
    if (!OPEN_STATUSES.includes(t.status)) return 'That ticket is closed. Comment on it to reopen it first.'
    return {
      title: `Make #${t.number} ${input.urgency === 'urgent' ? 'Urgent' : 'Wishlist'}?`,
      lines: [{ label: 'Ticket', value: `#${t.number} ${cleanSubject(t.subject)}` }],
      confirmLabel: 'Change it',
      action: `Change ticket #${t.number} to ${input.urgency}`,
      input,
    }
  },
  execute: async (actor, input) => {
    const t = await ticketByNumber(input.number)
    if (!t || !isFiler(t, actor.email)) return { ok: false, error: 'That ticket isn’t yours.' }
    const r = await setFilerUrgency(t, input.urgency)
    return r.ok ? { ok: true, message: `#${t.number} is now ${input.urgency === 'urgent' ? 'Urgent' : 'Wishlist'}.` } : r
  },
  label: 'Getting the change ready…',
}

const setStatus: AgentTool<{ number: number; status: string }> = {
  name: 'set_ticket_status',
  description: 'Developers: change any ticket’s status (new, triaged, in_progress, waiting, resolved, wont_fix).',
  family: 'tickets',
  risk: 'write',
  parameters: { type: 'object', properties: { number: TICKET_PARAM, status: { type: 'string', enum: TICKET_STATUSES.map((s) => s.key) } }, required: ['number', 'status'] },
  parse: (raw) => {
    const n = needNumber(raw.number)
    if (typeof n === 'string') return n
    const status = TICKET_STATUSES.find((s) => s.key === raw.status)?.key
    return status ? { number: n, status } : 'Pick a status.'
  },
  allowed: inSections('support'),
  scope: async (_actor, { number }) => ((await ticketByNumber(number)) ? true : `There’s no ticket #${number}.`),
  propose: async (_actor, input) => {
    const t = (await ticketByNumber(input.number))!
    return {
      title: `Set #${t.number} to ${statusLabel(input.status)}?`,
      lines: [
        { label: 'Ticket', value: `#${t.number} ${t.subject}` },
        { label: 'Now', value: statusLabel(t.status) },
      ],
      confirmLabel: 'Change status',
      note: t.pro_user_id && input.status === 'resolved' ? 'The dealer is emailed that it’s resolved.' : undefined,
      action: `Set ticket #${t.number} to ${input.status}`,
      input,
    }
  },
  execute: async (_actor, input) => {
    const t = await ticketByNumber(input.number)
    if (!t) return { ok: false, error: 'That ticket is gone.' }
    const r = await setTicketStatus(t.id, { status: t.status, lastReplyAt: t.last_reply_at }, input.status)
    return r.ok ? { ok: true, message: `#${t.number} is now ${statusLabel(input.status)}.` } : r
  },
  label: 'Getting the change ready…',
}

// ─── Support actions the person's role already has ───────────────────────

const resendWarranty: AgentTool<{ registration_id: string }> = {
  name: 'resend_warranty_email',
  description: 'Email a customer their warranty certificate again (and the installer, when there is one), once the warranty is approved (one registered before the warranty review began has its certificate already, unless it was marked Doesn’t qualify). It never sends a certificate that isn’t approved. Use the id from find_warranties.',
  family: 'actions',
  risk: 'write',
  parameters: { type: 'object', properties: { registration_id: { type: 'string', description: 'The warranty registration id from find_warranties' } }, required: ['registration_id'] },
  parse: (raw) => (UUID.test(str(raw.registration_id, 40)) ? { registration_id: str(raw.registration_id, 40) } : 'Use the registration id from find_warranties.'),
  allowed: inSections('warranties'),
  propose: async (_actor, input) => {
    const reviewOn = await reviewIsOn()
    const { data } = await createAdminClient()
      .from('warranty_registrations')
      .select(`id, name, email, order_number, installer_name, installer_email, status${reviewOn ? ', review_required' : ''}`)
      .eq('id', input.registration_id)
      .maybeSingle<{ id: string; name: string | null; email: string | null; order_number: string | null; installer_name: string | null; installer_email: string | null; status: string | null; review_required?: boolean | null }>()
    if (!data) return 'That warranty registration wasn’t found.'
    if (!data.email) return 'That registration has no customer email to send to.'
    // The certificate goes out only once a reviewer approves it (the warranty review, migration 060).
    if (!certificateOpens(data.status, reviewOn, data.review_required)) return 'That warranty isn’t approved, so there’s no certificate to send. It has to be approved on its page in Warranties first.'
    return {
      title: 'Resend the warranty certificate?',
      lines: [
        { label: 'Customer', value: `${data.name ?? 'Customer'} <${data.email}>` },
        ...(data.order_number ? [{ label: 'Order', value: String(data.order_number) }] : []),
        ...(data.installer_email ? [{ label: 'Installer', value: `${data.installer_name ?? 'Installer'} <${data.installer_email}>` }] : []),
      ],
      confirmLabel: 'Send emails',
      note: 'The customer gets the certificate link again. This can’t be unsent.',
      action: `Resend the warranty certificate for ${data.name ?? 'the customer'}${data.order_number ? ` (order ${data.order_number})` : ''}`,
      input,
    }
  },
  execute: async (_actor, input) => {
    // Loaded when used, as Curtis Live's warranty tool does: the review's emails stay out of every other tool's imports.
    const { resendCertificate } = await import('@/lib/portal/admin/warranty-actions')
    const r = await resendCertificate(input.registration_id)
    return r.ok ? { ok: true, message: r.message ?? 'Sent.', link: { href: `/portal/admin/warranties/${input.registration_id}/`, label: 'Open the registration' } } : r
  },
  label: 'Getting the email ready…',
}

const resendQuote: AgentTool<{ quote_id: string }> = {
  name: 'resend_quote_link',
  description: 'Email a buyer the link to their quote again. Use the quote_id from find_quotes. Sales reps can only do this for their own quotes.',
  family: 'actions',
  risk: 'write',
  parameters: { type: 'object', properties: { quote_id: { type: 'string', description: 'The quote_id from find_quotes' } }, required: ['quote_id'] },
  parse: (raw) => (UUID.test(str(raw.quote_id, 40)) ? { quote_id: str(raw.quote_id, 40) } : 'Use the quote_id from find_quotes.'),
  allowed: inSections('quotes'),
  scope: async (actor, { quote_id }) => {
    const q = await getQuote(quote_id)
    if (!q) return 'That quote wasn’t found.'
    if (actor.role === 'sales_rep' && !repSeesQuote(q, repForAdmin(actor, await getRepRoster())?.id ?? null)) return 'That quote belongs to another rep.'
    return true
  },
  propose: async (_actor, input) => {
    const q = (await getQuote(input.quote_id))!
    return {
      title: `Email quote ${q.number} again?`,
      lines: [
        { label: 'To', value: `${q.name} <${q.email}>` },
        { label: 'Quote', value: `${q.number} · ${money(q.total)} · ${q.status}` },
      ],
      confirmLabel: 'Send email',
      note: 'The buyer gets the link to their quote again.',
      action: `Email the link for quote ${q.number} to ${q.email}`,
      input,
    }
  },
  execute: async (_actor, input) => {
    const r = await resendQuoteLink(input.quote_id)
    return r.ok ? { ok: true, message: r.message ?? 'Sent.', link: { href: `/portal/admin/quotes/${input.quote_id}/`, label: 'Open the quote' } } : r
  },
  label: 'Getting the email ready…',
}

/** Every tool Crazy Curtis has for staff. Each person gets the ones their sections allow. */
export const STAFF_TOOLS: AgentTool[] = [
  backofficeHelp,
  searchKnowledge,
  findOrders,
  getOrder,
  findCustomers,
  findQuotes,
  findLeads,
  findWarranties,
  findContractors,
  myTickets,
  getTicketTool,
  findTickets,
  fileTicket,
  commentOnTicket,
  setUrgency,
  setStatus,
  resendWarranty,
  resendQuote,
] as AgentTool[]
