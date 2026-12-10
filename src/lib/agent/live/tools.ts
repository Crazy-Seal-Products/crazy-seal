import { createAdminClient } from '@/lib/supabase/admin'
import { getRepRoster, repForAdmin } from '@/lib/portal/admin/reps'
import { searchQuoteCustomers } from '@/lib/quotes/customer-search'
import { createAdminQuote } from '@/lib/quotes/admin-create'
import { resendQuoteLink } from '@/lib/quotes/admin-actions'
import { addQuoteEvent } from '@/lib/quotes/events'
import { claimLead, markLeadCalled } from '@/lib/portal/admin/lead-actions'
import { usd } from '@/lib/pricing/types'
import { roofSummary } from '@/lib/pricing/engine'
import { getQuote } from '@/lib/quotes/data'
import { repSeesQuote, type QuoteRow } from '@/lib/quotes/types'
import { finishFollowUp, logStaffNote, openFollowUps, recordHref } from '@/lib/notes/staff-notes'
import { cancelWaitingFor, latestWaiting, savedFor } from '../actions'
import { writeAudit, type AuditEntry } from '../audit'
import { decideAction } from '../registry'
import { STAFF_TOOLS } from '../staff/tools'
import { inSections, type Actor, type AgentTool, type ToolContext } from '../types'
import { applyChanges, draftLine, draftMissing, newQuoteItem, previewDraft, toAdminQuoteInput, type QuoteChanges } from './quote'
import { cleanWork, LIVE_LOG_TYPES, LIVE_RECORD_TYPES, newWorkId, type LiveLeadItem, type LiveLogItem, type LiveLogType, type LiveQuoteItem, type LiveRecordType } from './work'

/**
 * Curtis Live's tools (docs/agents/architecture.md, section 7b). They wrap the
 * same server functions the admin's own buttons use, so every rule those keep
 * (a rep's own quotes, the price lock, who may claim a lead) holds here too.
 *
 *   find_buyer      who a quote is for: customers, contractors, past quotes (the staff builder's search)
 *   quote           build the quote on the board: priced live, nothing saved
 *   save_quote      save it, not sent (direct: the back office only)
 *   send_quote      email it to the buyer (a card the person confirms)
 *   confirm_send    the person said yes to the waiting send card
 *   log             a call, note or follow-up about anything (direct)
 *   add_lead        someone new who called in (direct)
 *   follow_ups      their open follow-ups
 *   finish_follow_up  mark one done (direct)
 * plus the support Curtis's lookups (orders, customers, quotes, leads, warranties, contractors, the guide).
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** A quote's cards: when the quote changes, is saved or sent, or gets a new card, the waiting ones are cancelled. */
const QUOTE_CARDS = ['send_quote', 'save_quote']

/**
 * Cancels a board quote's waiting save and send cards in this chat, and shows them cancelled. False
 * when that couldn't be checked: a card might still be waiting, so nothing new should be offered.
 */
async function retireCards(actor: Actor, ctx: Pick<ToolContext, 'conversationId' | 'live'>, quoteId: string): Promise<boolean> {
  if (!ctx.conversationId) return true
  const { ok, cancelled } = await cancelWaitingFor(ctx.conversationId, actor.email, QUOTE_CARDS, quoteId)
  for (const card of cancelled) ctx.live?.card(card)
  return ok
}
const CARDS_UNCHECKED = 'Something went wrong checking this quote’s earlier cards. Try again in a moment.'

/**
 * A board quote still marked "not saved" that this chat already saved (a dropped response, a tab
 * that missed it): the saved quote, put back on the board, so it isn't saved a second time.
 */
async function catchUp(actor: Actor, ctx: Pick<ToolContext, 'conversationId' | 'live'>, item: LiveQuoteItem): Promise<LiveQuoteItem> {
  if (item.status !== 'draft' || !ctx.conversationId) return item
  const id = await savedFor(ctx.conversationId, actor.email, QUOTE_CARDS, item.id)
  if (!id) return item
  const found = await savedQuoteFor(actor, id)
  if (!found.ok) return item
  const q = found.quote
  const next: LiveQuoteItem = {
    ...item,
    status: 'saved',
    missing: [],
    saved: { quoteId: q.id, number: q.number, href: `/portal/admin/quotes/${q.id}/`, buyerLink: '', total: q.total, expiresAt: q.expires_at },
    updatedAt: new Date().toISOString(),
  }
  ctx.live?.emit(next)
  return next
}
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const actorOf = (a: Actor) => `${a.name} (Crazy Seal)`

const text = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null
  const t = v.replace(/\s+/g, ' ').trim().slice(0, max)
  return t || null
}
const longText = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null
  const t = v.trim().slice(0, max)
  return t || null
}
const number = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v.replace(/[,\s]/g, '').replace(/(ft|feet|sq)$/i, '')) : NaN
  return Number.isFinite(n) ? n : null
}

function liveOf(ctx: Pick<ToolContext, 'live'>) {
  if (!ctx.live) throw new Error('Curtis Live’s work board isn’t open.')
  return ctx.live
}

/** The quote a call is about: by its board id, else the newest one not sent yet. */
function quoteItem(ctx: Pick<ToolContext, 'live'>, id: string | null): LiveQuoteItem | null {
  const quotes = liveOf(ctx).work.filter((w): w is LiveQuoteItem => w.kind === 'quote')
  if (id) return quotes.find((q) => q.id === id) ?? null
  return [...quotes].reverse().find((q) => q.status === 'draft') ?? [...quotes].reverse().find((q) => q.status === 'saved') ?? null
}

/** What the model is told about a quote after each change: short, and what to ask next. */
function quoteReport(item: LiveQuoteItem): string {
  const p = item.preview
  return JSON.stringify({
    quote_id: item.id,
    status: item.status === 'draft' ? 'not saved yet' : item.status === 'saved' ? `saved as ${item.saved?.number}, not sent` : `sent to ${item.sent?.to}`,
    for: item.draft.audience === 'contractor' ? `contractor: ${item.draft.contractor?.name ?? 'not picked'}` : 'customer',
    buyer: item.draft.buyer,
    roof: p?.summary ?? item.draft.roof,
    price: p
      ? {
          total: usd(p.total),
          discount: p.discountPct ? `${p.discountPct}% (${p.discountName ?? 'discount'})` : 'none',
          shipping: p.shipping === 'free' ? 'free shipping' : `freight${p.shippingTotal != null ? ` ${usd(p.shippingTotal)}` : ', priced by staff'}`,
          items: p.lines.length,
          note: p.handoff,
          not_in_store: p.unavailable.length ? p.unavailable : undefined,
        }
      : null,
    problem: item.problem,
    still_needed: item.missing.length ? item.missing : 'nothing: ready to save',
  })
}

// ─── Who it's for ───

const findBuyer: AgentTool<{ query: string }> = {
  name: 'find_buyer',
  description:
    'Find who a quote is for, by name, company, email or phone: Shopify customers, contractors (with contractor_id for a quote at their price) and past quotes. Use before building a quote for someone named. Up to 8.',
  family: 'lookup',
  risk: 'read',
  parameters: { type: 'object', properties: { query: { type: 'string', description: 'A name, company, email or phone number.' } }, required: ['query'] },
  parse: (raw) => {
    const q = text(raw.query, 80)
    return q && q.replace(/[\s@.]/g, '').length >= 2 ? { query: q } : 'Give a name, company, email or phone to search for.'
  },
  allowed: inSections('quotes'),
  run: async (actor, { query }) => {
    const repId = actor.role === 'sales_rep' ? (repForAdmin(actor, await getRepRoster())?.id ?? null) : undefined
    const hits = await searchQuoteCustomers(query, { customers: actor.sections.includes('customers'), repId })
    if (!hits.length) return `Nobody matches "${query}". Take their details as a new customer.`
    // Several: the board shows the name they said at once; which record it is can wait for their answer.
    const several = hits.length > 1 ? `${hits.length} match. Put the name they said on the quote now, then ask which one it is (or whether it's someone new).\n` : ''
    return several + JSON.stringify(
      hits.map((h) => ({
        name: h.name,
        company: h.company,
        email: h.email,
        phone: h.phone,
        ship_to: h.shipTo,
        ...(h.contractor ? { contractor_id: h.contractor.id, contractor_place: h.contractor.place, my_contractor: h.contractor.mine } : {}),
        ...(h.customer ? { shopify_customer: { orders: h.customer.orders, spent: h.customer.spent, dealer: h.customer.isDealer } } : {}),
        ...(h.quotes ? { past_quotes: { count: h.quotes.count, last: h.quotes.lastNumber, last_total: usd(h.quotes.lastTotal), last_status: h.quotes.lastStatus, admin_link: `/portal/admin/quotes/${h.quotes.lastId}/` } } : {}),
      })),
    )
  },
  label: 'Looking them up…',
}

// ─── The quote ───

type QuoteToolInput = QuoteChanges & {
  quote_id: string | null
  new_quote: boolean
}

const QUOTE_FIELDS: Record<string, unknown> = {
  quote_id: { type: 'string', description: 'The board id of the quote to change. Leave out to keep working on the open quote (or start one).' },
  new_quote: { type: 'boolean', description: 'Start a separate new quote even though one is open.' },
  for: { type: 'string', enum: ['customer', 'contractor'], description: 'A customer (website price) or one of our contractors (their price).' },
  contractor_id: { type: ['string', 'null'], description: 'The contractor_id from find_buyer or find_contractors.' },
  contractor_name: { type: ['string', 'null'] },
  name: { type: ['string', 'null'], description: 'The buyer’s name.' },
  email: { type: ['string', 'null'] },
  phone: { type: ['string', 'null'] },
  company: { type: ['string', 'null'] },
  street: { type: ['string', 'null'], description: 'Ship-to street.' },
  city: { type: ['string', 'null'] },
  state: { type: ['string', 'null'], description: 'Two letters, e.g. FL.' },
  zip: { type: ['string', 'null'] },
  roof: { type: ['string', 'null'], enum: ['rv', 'commercial', 'residential', null] },
  over: { type: ['string', 'null'], enum: ['existing', 'deck', null], description: 'existing: over the roof they have; deck: bare wood decking.' },
  sqft: { type: ['number', 'null'], description: 'Flat roofs: the area in square feet.' },
  rv_length_ft: { type: ['number', 'null'], description: 'RVs: the length in feet (5 to 60).' },
  seams_ft: { type: ['number', 'null'], description: 'Flat roofs only, optional: linear feet of seams.' },
  color: { type: ['string', 'null'], enum: ['White', 'Gray', 'Tan', null] },
  notes: { type: ['string', 'null'], description: 'Notes for staff on the quote (the customer never sees them).' },
}

const quoteTool: AgentTool<QuoteToolInput> = {
  name: 'quote',
  description:
    'Build the price quote on the work board: send whatever you know (only the fields you learned; null clears one). It is priced live by the real pricing engine and shown at once. Nothing is saved or sent. The answer says what is still needed.',
  family: 'actions',
  risk: 'read',
  parameters: { type: 'object', properties: QUOTE_FIELDS },
  parse: (raw) => {
    const out: QuoteToolInput = { quote_id: text(raw.quote_id, 64), new_quote: raw.new_quote === true }
    const fields = out as Record<string, unknown>
    const set = <K extends keyof QuoteChanges>(k: K, v: QuoteChanges[K] | undefined) => {
      if (v !== undefined) fields[k] = v
    }
    const has = (k: string) => Object.prototype.hasOwnProperty.call(raw, k)
    if (raw.for === 'customer' || raw.for === 'contractor') out.for = raw.for
    if (has('contractor_id')) {
      const id = raw.contractor_id
      if (id !== null && !(typeof id === 'string' && UUID_RE.test(id))) return 'contractor_id must be the id find_buyer or find_contractors gave.'
      set('contractor_id', id as string | null)
      set('contractor_name', text(raw.contractor_name, 160))
    }
    for (const k of ['name', 'phone', 'company', 'street', 'city', 'state', 'zip'] as const) if (has(k)) set(k, text(raw[k], k === 'company' ? 160 : 120))
    if (has('email')) {
      const e = text(raw.email, 160)?.toLowerCase().replace(/\s+/g, '') ?? null
      if (e && !EMAIL_RE.test(e)) return `"${raw.email}" isn’t an email address. Ask them to spell it.`
      set('email', e)
    }
    if (has('roof')) {
      if (raw.roof !== null && !['rv', 'commercial', 'residential'].includes(String(raw.roof))) return 'roof must be rv, commercial or residential.'
      set('roof', raw.roof as QuoteChanges['roof'])
    }
    if (has('over')) {
      if (raw.over !== null && !['existing', 'deck'].includes(String(raw.over))) return 'over must be existing or deck.'
      set('over', raw.over as QuoteChanges['over'])
    }
    for (const k of ['sqft', 'rv_length_ft', 'seams_ft'] as const) {
      if (!has(k)) continue
      if (raw[k] === null) set(k, null)
      else {
        const n = number(raw[k])
        if (n == null || n < 0) return `${k} must be a number.`
        set(k, n)
      }
    }
    if (has('color')) {
      const c = raw.color === null ? null : ['White', 'Gray', 'Tan'].find((x) => x.toLowerCase() === String(raw.color).toLowerCase())
      if (c === undefined) return 'color must be White, Gray or Tan.'
      set('color', c as QuoteChanges['color'])
    }
    if (has('notes')) set('notes', longText(raw.notes, 3000))
    return out
  },
  allowed: inSections('quotes'),
  run: async (actor, input, ctx) => {
    const live = liveOf(ctx)
    let item = input.new_quote ? null : quoteItem(ctx, input.quote_id)
    if (input.quote_id && !item) return `There’s no quote ${input.quote_id} on the board. Leave quote_id out to work on the open one.`
    if (item && item.status !== 'draft') {
      return `${item.saved?.number ?? 'That quote'} is already ${item.status === 'sent' ? 'sent' : 'saved'}, so it can’t change here. Start a new one (new_quote: true), or they can press Edit on its page: ${item.saved?.href}`
    }
    item ??= newQuoteItem(newWorkId('q'))
    const draft = applyChanges(item.draft, input)
    const { preview, problem } = await previewDraft(draft)
    const next: LiveQuoteItem = { ...item, draft, preview, problem, missing: draftMissing(draft), updatedAt: new Date().toISOString() }
    live.emit(next)
    // A save or send card made for the quote before this change would act on the old one: it's cancelled.
    if (JSON.stringify(draft) !== JSON.stringify(item.draft) && !(await retireCards(actor, ctx, item.id))) return `${quoteReport(next)}\n${CARDS_UNCHECKED}`
    return quoteReport(next)
  },
  label: 'Working on the quote…',
}

/** A quote tool's input: the board id, plus (once proposed) the board's copy of the quote, kept for Confirm. */
type QuoteRef = { quote_id: string | null; item?: unknown; quote_db_id?: string; card_email?: string; card_total?: number; card_name?: string; card_roof?: string }
const parseRef = (raw: Record<string, unknown>): QuoteRef => ({
  quote_id: text(raw.quote_id, 64),
  ...(raw.item && typeof raw.item === 'object' ? { item: raw.item } : {}),
  ...(typeof raw.quote_db_id === 'string' && UUID_RE.test(raw.quote_db_id) ? { quote_db_id: raw.quote_db_id } : {}),
  // What a saved quote's card showed: Send stops if the quote no longer matches it.
  ...(typeof raw.card_email === 'string' ? { card_email: raw.card_email.slice(0, 160) } : {}),
  ...(typeof raw.card_total === 'number' && Number.isFinite(raw.card_total) ? { card_total: raw.card_total } : {}),
  ...(typeof raw.card_name === 'string' ? { card_name: raw.card_name.slice(0, 160) } : {}),
  ...(typeof raw.card_roof === 'string' ? { card_roof: raw.card_roof.slice(0, 300) } : {}),
})

/** The board item a card carries, as it was when the card was made (cleaned like anything else). */
const itemOf = (input: Record<string, unknown>): LiveQuoteItem | null => {
  const item = cleanWork([input.item])[0]
  return item?.kind === 'quote' ? item : null
}

/** A saved quote as the database has it now, if this person may send it (the same rule as the quote's page). */
async function savedQuoteFor(actor: Actor, id: string): Promise<{ ok: true; quote: QuoteRow } | { ok: false; error: string }> {
  const quote = await getQuote(id)
  if (!quote) return { ok: false, error: 'That quote isn’t there any more.' }
  if (actor.role === 'sales_rep' && !repSeesQuote(quote, repForAdmin(actor, await getRepRoster())?.id ?? null)) return { ok: false, error: 'That quote belongs to another rep.' }
  return { ok: true, quote }
}

const saveQuote: AgentTool<QuoteRef> = {
  name: 'save_quote',
  description:
    'Save the quote on the board (complete: nothing still needed). It is saved, not emailed. A customer gets nothing yet; a contractor sees it in their portal at once, so that one asks the person first. Use when they want the quote made.',
  family: 'actions',
  risk: 'write',
  // A customer's saved quote stays in the back office; a contractor's shows in their portal at once, so it keeps its card.
  direct: (input) => itemOf(input)?.draft.audience !== 'contractor',
  parameters: { type: 'object', properties: { quote_id: { type: 'string', description: 'Leave out for the open quote.' } } },
  parse: parseRef,
  allowed: inSections('quotes'),
  propose: async (actor, { quote_id }, ctx) => {
    const found = quoteItem(ctx, quote_id)
    if (!found) return 'There’s no quote on the board yet. Build it with quote first.'
    const item = await catchUp(actor, ctx, found)
    if (item.status !== 'draft') return `${item.saved?.number} is already saved (it's on the board now).`
    // One card per quote: one waiting for it (to save or send) is replaced by this one.
    if (!(await retireCards(actor, ctx, item.id))) return CARDS_UNCHECKED
    const missing = draftMissing(item.draft)
    if (missing.length) return `Not ready to save. Still needed: ${missing.join('; ')}.`
    const { preview, problem } = await previewDraft(item.draft)
    if (problem || !preview) return `It can’t be priced: ${problem ?? 'the roof isn’t complete'}.`
    const contractor = item.draft.audience === 'contractor'
    return {
      title: contractor ? `Save this quote for ${item.draft.contractor?.name ?? 'the contractor'}?` : 'Save this quote?',
      lines: [
        { label: 'For', value: draftLine(item.draft) },
        { label: 'Total', value: usd(preview.total) },
      ],
      confirmLabel: 'Save quote',
      note: contractor ? 'The contractor sees it in their portal as soon as it’s saved (no email goes).' : 'Saved only: the customer gets nothing until it’s sent.',
      action: `Save a price quote (not emailed) for ${draftLine(item.draft)}, total ${usd(preview.total)}`,
      input: { quote_id: item.id, item },
    }
  },
  execute: async (actor, input, ctx) => {
    const item = itemOf(input)
    if (!item) return { ok: false, error: 'That quote is gone from the board.' }
    const r = await createAdminQuote(toAdminQuoteInput(item.draft, false))
    if (!r.ok) return { ok: false, error: r.error }
    // Saved: any other card still waiting for this draft would save or send it a second time.
    await retireCards(actor, ctx, item.id)
    const { preview } = await previewDraft(item.draft).catch(() => ({ preview: null }))
    const next: LiveQuoteItem = {
      ...item,
      status: 'saved',
      preview,
      missing: [],
      saved: { quoteId: r.id, number: r.number, href: `/portal/admin/quotes/${r.id}/`, buyerLink: r.link, total: r.total, expiresAt: r.expiresAt },
      updatedAt: new Date().toISOString(),
    }
    return { ok: true, message: `${r.number} saved, ${usd(r.total)}. Not emailed yet.`, link: { href: next.saved!.href, label: r.number }, work: next }
  },
  label: 'Saving the quote…',
}

const sendQuote: AgentTool<QuoteRef> = {
  name: 'send_quote',
  description:
    'Email the quote on the board to its buyer (with its pay link and 72-hour price lock), saving it first if it isn’t. Only when they tell you to send it. Shows a card: nothing goes until they say yes (then call confirm_send) or press the button.',
  family: 'actions',
  risk: 'write',
  parameters: { type: 'object', properties: { quote_id: { type: 'string', description: 'Leave out for the open quote.' } } },
  parse: parseRef,
  allowed: inSections('quotes'),
  propose: async (actor, { quote_id }, ctx) => {
    const found = quoteItem(ctx, quote_id)
    if (!found) return 'There’s no quote on the board to send.'
    // Already saved by this chat (the board may not know): sent as that saved quote, never saved again.
    const item = await catchUp(actor, ctx, found)
    // One card per quote: one waiting for it (to save or send) is replaced by this one.
    if (!(await retireCards(actor, ctx, item.id))) return CARDS_UNCHECKED

    if (item.saved) {
      // A saved quote is sent as the database has it now (it may have been edited on its page since).
      const found = await savedQuoteFor(actor, item.saved.quoteId)
      if (!found.ok) return found.error
      const q = found.quote
      if (q.status !== 'open' && q.status !== 'checkout') return `${q.number} is ${q.status}, so there’s nothing to send.`
      return {
        title: item.status === 'sent' ? `Send ${q.number} again?` : `Email ${q.number} to ${q.name || q.email}?`,
        lines: [
          { label: 'To', value: `${q.name || q.email} <${q.email}>` },
          { label: 'Quote', value: `${q.number} · ${roofSummary(q.inputs)}` },
          { label: 'Total', value: usd(q.total) },
        ],
        confirmLabel: 'Send quote',
        note: 'The customer gets an email with the quote and its pay link. The price holds for 72 hours.',
        action: `Email the price quote ${q.number} to ${q.name || q.email} <${q.email}>`,
        input: { quote_id: item.id, item, quote_db_id: q.id, card_email: q.email, card_total: q.total, card_name: q.name ?? '', card_roof: roofSummary(q.inputs) },
      }
    }

    const to = item.draft.buyer.email
    if (!to) return 'It has no email to send to. Ask for the buyer’s email.'
    const missing = draftMissing(item.draft)
    if (missing.length) return `Not ready to send. Still needed: ${missing.join('; ')}.`
    const { preview } = await previewDraft(item.draft)
    const name = item.draft.buyer.name ?? to
    return {
      title: `Save and email this quote to ${name}?`,
      lines: [
        { label: 'To', value: `${name} <${to}>` },
        { label: 'Quote', value: draftLine(item.draft) },
        ...(preview ? [{ label: 'Total', value: usd(preview.total) }] : []),
      ],
      confirmLabel: 'Send quote',
      note: 'The customer gets an email with the quote and its pay link. The price holds for 72 hours.',
      action: `Email the price quote to ${name} <${to}>`,
      input: { quote_id: item.id, item, ...(preview ? { card_total: preview.total } : {}) },
    }
  },
  execute: async (actor, input, ctx) => {
    const item = itemOf(input)
    if (!item) return { ok: false, error: 'That quote is gone from the board.' }
    const at = new Date().toISOString()
    const dbId = typeof input.quote_db_id === 'string' ? input.quote_db_id : null
    if (dbId) {
      // The card showed an address and a total: if the quote was edited since, it isn't sent as is.
      const before = await savedQuoteFor(actor, dbId)
      if (!before.ok) return { ok: false, error: before.error }
      const b = before.quote
      const changed =
        (typeof input.card_email === 'string' && b.email !== input.card_email) ||
        (typeof input.card_total === 'number' && b.total !== input.card_total) ||
        (typeof input.card_name === 'string' && (b.name ?? '') !== input.card_name) ||
        (typeof input.card_roof === 'string' && roofSummary(b.inputs) !== input.card_roof)
      if (changed) {
        return { ok: false, error: `${before.quote.number} changed after this card was shown (now ${before.quote.email}, ${usd(before.quote.total)}). Ask Curtis to send it again to see the new card.` }
      }
      const r = await resendQuoteLink(dbId)
      if (!r.ok) return { ok: false, error: r.error }
      // The board shows what was actually sent: the quote as it is now.
      const found = await savedQuoteFor(actor, dbId)
      const q = found.ok ? found.quote : null
      const next: LiveQuoteItem = {
        ...item,
        status: 'sent',
        saved: item.saved && q ? { ...item.saved, number: q.number, total: q.total, expiresAt: q.expires_at } : item.saved,
        sent: { to: q?.email ?? item.draft.buyer.email ?? '', at, emailed: true, payUrl: q?.invoice_url ?? null },
        updatedAt: at,
      }
      await retireCards(actor, ctx, item.id)
      return { ok: true, message: r.message ?? `Sent to ${next.sent!.to}`, link: { href: `/portal/admin/quotes/${dbId}/`, label: q?.number ?? 'Quote' }, work: next }
    }
    // The card showed a total: if today's price differs, the email would promise another one.
    if (typeof input.card_total === 'number') {
      const { preview: now } = await previewDraft(item.draft).catch(() => ({ preview: null }))
      if (now && now.total !== input.card_total) return { ok: false, error: `The price changed since this card was shown (now ${usd(now.total)}). Ask Curtis to send it again to see the new card.` }
    }
    const r = await createAdminQuote(toAdminQuoteInput(item.draft, true))
    if (!r.ok) return { ok: false, error: r.error }
    await retireCards(actor, ctx, item.id)
    const saved = { quoteId: r.id, number: r.number, href: `/portal/admin/quotes/${r.id}/`, buyerLink: r.link, total: r.total, expiresAt: r.expiresAt }
    const { preview } = await previewDraft(item.draft).catch(() => ({ preview: null }))
    const next: LiveQuoteItem = {
      ...item,
      status: r.emailed ? 'sent' : 'saved',
      saved,
      preview,
      sent: r.sent ? { to: r.sent.to, at: r.sent.at, emailed: r.sent.emailed, payUrl: r.sent.payUrl } : null,
      missing: [],
      updatedAt: at,
    }
    // Saved either way; the message says when the email didn't go.
    return { ok: true, message: r.message, link: { href: saved.href, label: r.number }, work: next }
  },
  label: 'Getting the email ready…',
}

const confirmSend: AgentTool<{ action_id?: string }> = {
  name: 'confirm_send',
  description:
    'The person just said yes to a card they were shown in an earlier message (sending a quote, or saving a contractor’s quote): "yes", "go ahead", "send it", "save it". This presses its button for them. Never in the same message as the card: they must see it first.',
  family: 'actions',
  risk: 'write',
  direct: true,
  // It stands in for the person's own press of Send quote: the check must be sure they said yes.
  minPolicy: 0.8,
  parameters: { type: 'object', properties: {} },
  // The card's id is the server's own (set in propose), kept when a card is parsed again on Confirm.
  parse: (raw) => (typeof raw.action_id === 'string' && UUID_RE.test(raw.action_id) ? { action_id: raw.action_id } : {}),
  allowed: inSections('quotes'),
  propose: async (actor, _input, ctx) => {
    if (!ctx.conversationId) return 'There’s no card waiting.'
    const row = await latestWaiting(ctx.conversationId, actor.email, QUOTE_CARDS)
    if (!row) return 'There’s no card waiting (it may have expired, been pressed, or been replaced). If they still want it, call send_quote (to email it) or save_quote (to save it) again.'
    // A card made in this same message hasn't been seen yet: the yes has to come after it.
    if (ctx.live?.proposedThisTurn.has(row.id)) return `They haven’t seen that card yet. Tell them to check it and say yes (or press ${row.summary.confirmLabel}); don’t press it for them now.`
    // By voice, the yes has to start after the card was on their screen: words begun before it (or a
    // customer on speaker, or an echo) can't count as a yes to it.
    if (ctx.live?.voice && !ctx.live.voice.cardsSeen.includes(row.id)) return `They started saying that before the card was on their screen, so it can’t count as a yes to it. Tell them what it will do in a sentence and ask them to say yes now (or press ${row.summary.confirmLabel}).`
    // The card's copy of the quote must still be the board's: otherwise it would send something else.
    const card = itemOf(row.input)
    const now = card ? (ctx.live?.work.find((w) => w.id === card.id) as LiveQuoteItem | undefined) : undefined
    if (card && now && (JSON.stringify(now.draft) !== JSON.stringify(card.draft) || now.saved?.quoteId !== card.saved?.quoteId)) {
      await retireCards(actor, ctx, card.id)
      return 'The quote changed after that card was made, so the card was cancelled. Call the tool again to show them a new one.'
    }
    return {
      title: row.summary.title,
      lines: row.summary.lines,
      confirmLabel: row.summary.confirmLabel,
      action: `Say yes to the waiting card and do it: ${row.summary.action}`,
      input: { action_id: row.id },
    }
  },
  execute: async (actor, input, ctx) => {
    const audits: AuditEntry[] = []
    const r = await decideAction({ tools: LIVE_TOOLS, actor, actionId: String(input.action_id ?? ''), decision: 'confirm', onAudit: (e) => audits.push(e) })
    await writeAudit(audits)
    if (r.card) ctx.live?.card(r.card)
    if (!r.ok) return { ok: false, error: r.error }
    return { ok: true, message: r.message, ...(r.work ? { work: r.work } : {}) }
  },
  label: 'Doing it…',
}

// ─── Logging ───

const SECTION_OF: Record<LiveRecordType, Parameters<typeof inSections>[0] | null> = {
  lead: 'leads',
  quote: 'quotes',
  customer: 'customers',
  contractor: 'contractors',
  order: 'orders',
  warranty: 'warranties',
  project: 'projects',
  other: null,
}

/** Where each kind of record lives, by the id in its admin page's address. */
const RECORD_TABLE: Record<Exclude<LiveRecordType, 'other' | 'quote'>, { table: string; column: string; uuid: boolean }> = {
  lead: { table: 'leads', column: 'id', uuid: true },
  customer: { table: 'shopify_customers', column: 'legacy_resource_id', uuid: false },
  contractor: { table: 'contractors', column: 'id', uuid: true },
  order: { table: 'shopify_orders', column: 'legacy_resource_id', uuid: false },
  warranty: { table: 'warranty_registrations', column: 'id', uuid: true },
  project: { table: 'projects', column: 'id', uuid: true },
}

async function recordExists(type: Exclude<LiveRecordType, 'other' | 'quote'>, id: string): Promise<boolean> {
  const where = RECORD_TABLE[type]
  if (where.uuid && !UUID_RE.test(id)) return false
  const { data, error } = await createAdminClient().from(where.table).select(where.column).eq(where.column, id).limit(1)
  if (error) {
    console.error(`[curtis live] ${type} not checked`, error.message)
    return false
  }
  return (data ?? []).length > 0
}

type LogInput = {
  about_type: LiveRecordType
  about_id: string | null
  about_label: string
  kind: LiveLogType
  note: string
  follow_up_on: string | null
}

const logTool: AgentTool<LogInput> = {
  name: 'log',
  description:
    'Log a call, note, email, text, visit or meeting about anything in the back office, with an optional follow-up day. Find the record first with a lookup and pass the id from its admin_link (for a quote, the long id in /portal/admin/quotes/<id>/, not its Q- number) and its name. Website projects and anything without a lookup: use about_type "other" with a clear label. Saved at once for staff only (customers never see it).',
  family: 'actions',
  risk: 'write',
  direct: true,
  parameters: {
    type: 'object',
    properties: {
      about_type: { type: 'string', enum: LIVE_RECORD_TYPES.map((t) => t.key) },
      about_id: { type: ['string', 'null'], description: 'The record’s id from its admin_link (e.g. the uuid in /portal/admin/leads/<id>/, an order’s number in /portal/admin/orders/<id>/). Null for "other".' },
      about_label: { type: 'string', description: 'What the record is called: a person, company, quote or order number.' },
      kind: { type: 'string', enum: LIVE_LOG_TYPES.map((t) => t.key) },
      note: { type: 'string', description: 'The note, clear and brief, in their meaning.' },
      follow_up_on: { type: ['string', 'null'], description: 'A day to follow up, YYYY-MM-DD, worked out from Today. Null for none.' },
    },
    required: ['about_type', 'about_label', 'kind', 'note'],
  },
  parse: (raw) => {
    const about_type = LIVE_RECORD_TYPES.find((t) => t.key === raw.about_type)?.key
    if (!about_type) return 'about_type must be one of: lead, quote, customer, contractor, order, warranty, project, other.'
    const kind = LIVE_LOG_TYPES.find((t) => t.key === raw.kind)?.key
    if (!kind) return 'kind must be call, note, email, text, visit or meeting.'
    const note = longText(raw.note, 4000)
    if (!note) return 'Write the note.'
    const about_id = about_type === 'other' ? null : text(raw.about_id, 64)
    if (about_type !== 'other' && !about_id) return 'Find the record first and give its id (or use about_type "other").'
    if (about_id && !/^[\w-]+$/.test(about_id)) return 'about_id must be the id from the record’s admin_link.'
    const follow = raw.follow_up_on == null || raw.follow_up_on === '' ? null : String(raw.follow_up_on)
    if (follow && (!DAY_RE.test(follow) || Number.isNaN(Date.parse(follow)))) return 'follow_up_on must be a date, YYYY-MM-DD.'
    return { about_type, about_id, about_label: text(raw.about_label, 200) ?? about_type, kind, note, follow_up_on: follow }
  },
  allowed: (actor) => actor.kind === 'staff',
  scope: async (actor, input) => {
    const section = SECTION_OF[input.about_type]
    if (section && !actor.sections.includes(section)) return `Their role can’t open ${input.about_type}s, so they can’t log about one.`
    if (input.about_type === 'other' || !input.about_id) return true
    // The record must be real (a made-up id would leave a note nobody finds), and a quote one this person may open.
    if (input.about_type === 'quote') {
      const found = UUID_RE.test(input.about_id) ? await savedQuoteFor(actor, input.about_id) : ({ ok: false, error: 'That quote wasn’t found.' } as const)
      return found.ok ? true : found.error
    }
    return (await recordExists(input.about_type, input.about_id)) ? true : `That ${input.about_type} wasn’t found. Look it up first and use the id in its admin_link.`
  },
  propose: async (_actor, input) => ({
    title: `Log ${input.kind}`,
    lines: [
      { label: 'About', value: `${input.about_type}: ${input.about_label}` },
      { label: 'Note', value: input.note.slice(0, 300) },
      ...(input.follow_up_on ? [{ label: 'Follow up', value: input.follow_up_on }] : []),
    ],
    confirmLabel: 'Log it',
    action: `Log a ${input.kind} about ${input.about_type} "${input.about_label}"${input.follow_up_on ? ` with a follow-up on ${input.follow_up_on}` : ''}: ${input.note.slice(0, 160)}`,
    input: { ...input },
  }),
  execute: async (actor, input, ctx) => {
    const i = input as unknown as LogInput
    const saved = await logStaffNote({
      recordType: i.about_type,
      recordId: i.about_id,
      recordLabel: i.about_label,
      kind: i.kind,
      body: i.note,
      followUpOn: i.follow_up_on,
      author: { email: actor.email, name: actor.name },
      source: 'curtis_live',
      files: ctx.live?.files ?? [],
    })
    if (!saved.ok) return { ok: false, error: saved.error }
    // Where the record keeps its own history, the note shows there too (best effort: the note is saved either way).
    if (i.about_type === 'quote' && i.about_id && UUID_RE.test(i.about_id)) {
      await addQuoteEvent(i.about_id, 'note', i.note.slice(0, 1000), { actor: actorOf(actor), data: { staffNoteId: saved.note.id, kind: i.kind } }).catch(() => undefined)
    }
    if (i.about_type === 'lead' && i.kind === 'call' && i.about_id && UUID_RE.test(i.about_id)) {
      await markLeadCalled(i.about_id).catch(() => undefined)
    }
    const href = recordHref(i.about_type, i.about_id)
    const item: LiveLogItem = {
      kind: 'log',
      id: newWorkId('n'),
      noteId: saved.note.id,
      about: { type: i.about_type, id: i.about_id, label: i.about_label, href },
      type: i.kind,
      note: i.note,
      followUpOn: i.follow_up_on,
      at: saved.note.createdAt,
    }
    return { ok: true, message: `Logged${i.follow_up_on ? `, follow-up ${i.follow_up_on}` : ''}.`, ...(href ? { link: { href, label: i.about_label } } : {}), work: item }
  },
  label: 'Logging it…',
}

type LeadInput = {
  name: string
  email: string | null
  phone: string | null
  company: string | null
  wants: 'quote' | 'business' | 'contact'
  project: 'rv' | 'commercial' | 'residential' | null
  zip: string | null
  details: string
}

const PROJECT_TYPE = { rv: 'RV', commercial: 'Commercial', residential: 'Residential' } as const

const addLead: AgentTool<LeadInput> = {
  name: 'add_lead',
  description:
    'Add a new lead: someone who called or wrote in and isn’t in the system yet (look first). wants: quote (a price), business (to work with us as a contractor or dealer), contact (a question). A Sales rep’s new lead is theirs.',
  family: 'actions',
  risk: 'write',
  direct: true,
  parameters: {
    type: 'object',
    properties: {
      name: { type: 'string' },
      email: { type: ['string', 'null'] },
      phone: { type: ['string', 'null'] },
      company: { type: ['string', 'null'] },
      wants: { type: 'string', enum: ['quote', 'business', 'contact'] },
      project: { type: ['string', 'null'], enum: ['rv', 'commercial', 'residential', null] },
      zip: { type: ['string', 'null'] },
      details: { type: 'string', description: 'What they want, in a sentence or two.' },
    },
    required: ['name', 'wants', 'details'],
  },
  parse: (raw) => {
    const name = text(raw.name, 120)
    if (!name) return 'Give their name.'
    const email = text(raw.email, 160)?.toLowerCase().replace(/\s+/g, '') ?? null
    if (email && !EMAIL_RE.test(email)) return `"${raw.email}" isn’t an email address. Ask them to spell it.`
    const phone = text(raw.phone, 40)
    if (phone && phone.replace(/\D/g, '').length < 10) return 'Check the phone number: it needs 10 digits.'
    if (!email && !phone) return 'A lead needs an email or a phone number.'
    const wants = (['quote', 'business', 'contact'] as const).find((w) => w === raw.wants) ?? 'contact'
    const project = (['rv', 'commercial', 'residential'] as const).find((p) => p === raw.project) ?? null
    return { name, email, phone, company: text(raw.company, 160), wants, project, zip: text(raw.zip, 10), details: longText(raw.details, 2000) ?? '' }
  },
  allowed: inSections('leads'),
  propose: async (_actor, input) => ({
    title: 'Add this lead?',
    lines: [
      { label: 'Name', value: `${input.name}${input.company ? `, ${input.company}` : ''}` },
      { label: 'Contact', value: [input.email, input.phone].filter(Boolean).join(' · ') },
      { label: 'Wants', value: input.details.slice(0, 200) },
    ],
    confirmLabel: 'Add lead',
    action: `Add a new lead for ${input.name}${input.company ? ` (${input.company})` : ''}: ${input.details.slice(0, 120)}`,
    input: { ...input },
  }),
  execute: async (actor, input) => {
    const i = input as unknown as LeadInput
    const { data, error } = await createAdminClient()
      .from('leads')
      .insert({
        name: i.name,
        email: i.email,
        phone: i.phone,
        business_name: i.company,
        location: i.zip,
        project_type: i.project ? PROJECT_TYPE[i.project] : null,
        lead_type: i.wants,
        texting_consent: false,
        message: `Logged by ${actor.name} (Crazy Seal) with ${'Curtis Live'}: ${i.details}`,
        source_page: '/portal/admin/live/',
      })
      .select('id, created_at')
      .single<{ id: string; created_at: string }>()
    if (error) {
      console.error('[curtis live] lead not added', error.message)
      return { ok: false, error: 'The lead couldn’t be added. Try again.' }
    }
    // A Sales rep's own lead (best effort: before 058, or for other roles, it stays unclaimed).
    if (actor.role === 'sales_rep') await claimLead(data.id).catch(() => undefined)
    const item: LiveLeadItem = {
      kind: 'lead',
      id: newWorkId('l'),
      leadId: data.id,
      name: i.name,
      company: i.company,
      email: i.email,
      phone: i.phone,
      interest: i.details.slice(0, 200),
      href: `/portal/admin/leads/${data.id}/`,
      at: data.created_at,
    }
    return { ok: true, message: `Added ${i.name} as a new lead.`, link: { href: item.href, label: i.name }, work: item }
  },
  label: 'Adding the lead…',
}

const followUps: AgentTool<Record<string, never>> = {
  name: 'follow_ups',
  description: 'Their open follow-ups (from what they logged): overdue and today first.',
  family: 'lookup',
  risk: 'read',
  parameters: { type: 'object', properties: {} },
  parse: () => ({}),
  allowed: (actor) => actor.kind === 'staff',
  run: async (actor) => {
    const list = await openFollowUps(actor.email, 20)
    if (!list.length) return 'No open follow-ups.'
    return JSON.stringify(
      list.map((n) => ({ note_id: n.id, follow_up_on: n.followUpOn, about: `${n.recordType}: ${n.recordLabel}`, note: n.body.slice(0, 300), admin_link: recordHref(n.recordType, n.recordId) })),
    )
  },
  label: 'Checking your follow-ups…',
}

const finishFollowUpTool: AgentTool<{ note_id: string }> = {
  name: 'finish_follow_up',
  description: 'Mark one of their follow-ups done (note_id from follow_ups).',
  family: 'actions',
  risk: 'write',
  direct: true,
  parameters: { type: 'object', properties: { note_id: { type: 'string' } }, required: ['note_id'] },
  parse: (raw) => (typeof raw.note_id === 'string' && UUID_RE.test(raw.note_id) ? { note_id: raw.note_id } : 'note_id must come from follow_ups.'),
  allowed: (actor) => actor.kind === 'staff',
  propose: async (_actor, { note_id }) => ({
    title: 'Mark this follow-up done?',
    lines: [],
    confirmLabel: 'Done',
    action: `Mark follow-up ${note_id} done`,
    input: { note_id },
  }),
  execute: async (actor, input) => ((await finishFollowUp(String(input.note_id), actor.email)) ? { ok: true, message: 'Marked done.' } : { ok: false, error: 'That follow-up wasn’t found, or was done already.' }),
  label: 'Marking it done…',
}

/** The support Curtis's lookups Curtis Live keeps. */
const LOOKUPS = ['backoffice_help', 'search_knowledge', 'find_orders', 'get_order', 'find_customers', 'find_quotes', 'find_leads', 'find_warranties', 'find_contractors']

export const LIVE_TOOLS: AgentTool[] = [
  findBuyer,
  quoteTool,
  saveQuote,
  sendQuote,
  confirmSend,
  logTool,
  addLead,
  followUps,
  finishFollowUpTool,
  ...STAFF_TOOLS.filter((t) => LOOKUPS.includes(t.name)),
] as AgentTool[]
