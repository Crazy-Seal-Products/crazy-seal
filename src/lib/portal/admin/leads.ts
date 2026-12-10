import { cache } from 'react'
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAllRows, forget, memo } from './cache'
import { dayKey } from './format'
import { windowFor, type Period } from './ranges'
import { allCustomers, inWindow } from './sales'
import {
  ageLabel,
  hotFlags,
  quoteValue,
  LEAD_STATUSES,
  LEAD_STATUS_FILTERS,
  LEAD_TYPES,
  leadSource,
  OPEN_STATUSES,
  OWNER_SCOPES,
  statusOptions,
  type BoardGroup,
  type HotFlag,
  type LeadQuote,
  type LeadSource,
  type LeadSourceFilter,
  type LeadStatus,
  type LeadStatusFilter,
  type LeadType,
  type LeadTypeFilter,
  type OwnerRef,
  type OwnerScope,
} from './lead-stages'
import { ownerMap, salesReps } from './lead-owners'
import { getLeadSettings, isNotMigrated, type LeadSettings } from './lead-settings'

export * from './lead-stages'

/**
 * Website leads (the `leads` table): purchase quotes, dealer / partner
 * inquiries and general contact messages. Every website lead is also pushed to
 * Zoho CRM when it is submitted; the status here is the site's own pipeline.
 *
 * Since migration 058 a lead can have an owner (the Sales rep working it, see
 * ./lead-owners), a contractor it was referred to, and a history of who
 * changed what (lead_events). Until 058 is applied those read as empty and
 * `ready` is false, so the pages hide what can't be saved yet.
 */

export interface LeadRow {
  id: string
  created_at: string
  name: string | null
  email: string | null
  phone: string | null
  lead_type: string | null
  status: string | null
  source_page: string | null
  location: string | null
  message: string | null
  project_type: string | null
  square_footage: string | null
  rv_year: string | null
  rv_make: string | null
  rv_model: string | null
  rv_length: string | null
  business_name: string | null
  business_type: string | null
  how_heard: string | null
  website: string | null
  photo_urls: string[] | null
  first_utm_source: string | null
  first_utm_medium: string | null
  first_utm_campaign: string | null
  first_landing_page: string | null
  first_referrer: string | null
  texting_consent: boolean | null
  zoho_lead_id: string | null
  zoho_synced_at: string | null
  /** Set for a quote request from a contractor's page (those aren't sent to Zoho). */
  contractor_id: string | null
  // Migration 058 (null before it):
  /** The Sales rep working the lead (staff.id). */
  owner_staff_id: string | null
  claimed_at: string | null
  /** Someone else assigned it to its owner, who hasn't opened it yet. */
  owner_notice_at: string | null
  /** The contractor staff handed the lead to. */
  referred_contractor_id: string | null
  referred_at: string | null
  status_changed_at: string | null
  /** Someone pressed "Called them" (answers a request for a call). */
  called_at: string | null
}

const LEAD_COLS =
  'id, created_at, name, email, phone, lead_type, status, source_page, location, message, project_type, square_footage, rv_year, rv_make, rv_model, rv_length, business_name, business_type, how_heard, website, photo_urls, first_utm_source, first_utm_medium, first_utm_campaign, first_landing_page, first_referrer, texting_consent, zoho_lead_id, zoho_synced_at, contractor_id'
const OWNER_COLS = 'owner_staff_id, claimed_at, owner_notice_at, referred_contractor_id, referred_at, status_changed_at, called_at'
const NO_OWNER = { owner_staff_id: null, claimed_at: null, owner_notice_at: null, referred_contractor_id: null, referred_at: null, status_changed_at: null, called_at: null }

/** A read that names a column 058 adds, before 058 is applied. */
function missingOwnerColumns(message: string): boolean {
  return /(owner_staff_id|claimed_at|owner_notice_at|referred_contractor_id|referred_at|status_changed_at|called_at)/.test(message) && /does not exist|could not find|schema cache/i.test(message)
}

export function leadType(r: Pick<LeadRow, 'lead_type'>): LeadType {
  return r.lead_type === 'business' ? 'business' : r.lead_type === 'quote' ? 'quote' : 'contact'
}

export function leadStatus(r: Pick<LeadRow, 'status'>): LeadStatus {
  return (LEAD_STATUSES.find((s) => s.key === r.status)?.key ?? 'new') as LeadStatus
}

/** What the person asked about, in a few words. */
export function leadInterest(r: LeadRow): string {
  if (leadType(r) === 'business') return [r.business_name, r.business_type].filter(Boolean).join(' · ') || 'Dealer inquiry'
  const rv = [r.rv_year, r.rv_make, r.rv_model].filter(Boolean).join(' ')
  if (rv) return `${rv}${r.rv_length ? ` · ${r.rv_length} ft` : ''}`
  // Some forms send the size with its unit already ("600-700 SQ FT"): add “sq ft” only when it isn't there.
  const size = r.square_footage ? (/sq\.?\s*f(ee)?t|square|ft²/i.test(r.square_footage) ? r.square_footage : `${r.square_footage} sq ft`) : null
  return [r.project_type, size].filter(Boolean).join(' · ') || '—'
}

export const LEADS_CACHE_KEY = 'leads'
const LEADS_TTL_MS = 5_000

/** Before 058: when the owner columns were last found missing, so they aren't tried (and logged) on every read. */
let notReadyUntil = 0

/** Every lead, newest first, and whether 058's columns came with them. */
function allLeads(): Promise<{ rows: LeadRow[]; ready: boolean }> {
  // A few seconds only: each server keeps its own copy, and who owns a lead must look the same to
  // every rep (one rep's claim reaches the others' open pages on their next refresh, see LiveRefresh).
  return memo(LEADS_CACHE_KEY, LEADS_TTL_MS, async () => {
    const supabase = createAdminClient()
    const read = (cols: string) =>
      fetchAllRows<LeadRow>((from, to) =>
        supabase.from('leads').select(cols).order('created_at', { ascending: false }).order('id').range(from, to).returns<LeadRow[]>(),
      )
    const withoutOwners = async () => ({ rows: (await read(LEAD_COLS)).map((r) => ({ ...r, ...NO_OWNER })), ready: false })
    if (Date.now() < notReadyUntil) return withoutOwners()
    try {
      return { rows: await read(`${LEAD_COLS}, ${OWNER_COLS}`), ready: true }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (!missingOwnerColumns(message)) throw err
      console.warn('[leads] lead owners need migration 058; showing leads without them')
      notReadyUntil = Date.now() + 60_000
      return withoutOwners()
    }
  })
}

const ACTIVE_QUOTE = ['open', 'checkout']
/** Which of a lead's quotes it shows: an open one, else an ordered one, else its newest. */
const quoteRank = (status: string) => (ACTIVE_QUOTE.includes(status) ? 2 : status === 'ordered' ? 1 : 0)

/** Each lead's quote: its newest open one, else its newest ordered one, else its newest. */
function leadQuotes(): Promise<Map<string, LeadQuote>> {
  return memo('lead-quotes', LEADS_TTL_MS, async () => {
    const supabase = createAdminClient()
    const rows = await fetchAllRows<LeadQuote & { lead_id: string; created_at: string }>((from, to) =>
      supabase
        .from('quotes')
        .select('id, lead_id, number, total, status, handoff, expires_at, created_at, company')
        .not('lead_id', 'is', null)
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to)
        .returns<(LeadQuote & { lead_id: string; created_at: string })[]>(),
    ).catch((err) => {
      console.error('[leads] quotes could not be read; leads show without their quote', err)
      return []
    })
    const asked = await specialistRequests()
    const out = new Map<string, LeadQuote>()
    for (const q of rows) {
      const quote = { id: q.id, number: q.number, total: Number(q.total) || 0, status: q.status, handoff: q.handoff ?? null, expires_at: q.expires_at, asked_at: asked.get(q.id) ?? null, company: q.company ?? null }
      const had = out.get(q.lead_id)
      // Newest first: an older quote replaces the one kept only when it ranks higher.
      if (!had || quoteRank(quote.status) > quoteRank(had.status)) out.set(q.lead_id, quote)
    }
    return out
  })
}

/**
 * When each quote's buyer last asked for someone to call ("Talk to a
 * specialist", or "Speak to a sales rep" when saving): its newest handoff
 * line with that request (src/lib/quotes/handoff.ts). By quote id.
 */
async function specialistRequests(quoteIds?: string[]): Promise<Map<string, string>> {
  const supabase = createAdminClient()
  const rows = await fetchAllRows<{ quote_id: string; at: string; data: { request?: string } | null }>((from, to) => {
    let q = supabase.from('quote_events').select('quote_id, at, data').eq('kind', 'handoff')
    if (quoteIds) q = q.in('quote_id', quoteIds)
    return q.order('at', { ascending: false }).order('id').range(from, to).returns<{ quote_id: string; at: string; data: { request?: string } | null }[]>()
  }).catch((err) => {
    console.error('[leads] specialist requests could not be read', err)
    return []
  })
  const out = new Map<string, string>()
  for (const e of rows) if (e.data?.request === 'specialist' && !out.has(e.quote_id)) out.set(e.quote_id, e.at)
  return out
}

/** Contractor names for the given ids (company, else the person). */
async function contractorNames(ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const unique = [...new Set(ids)]
  for (let i = 0; i < unique.length; i += 200) {
    const { data, error } = await createAdminClient()
      .from('contractors')
      .select('id, company, first_name, last_name, email')
      .in('id', unique.slice(i, i + 200))
    if (error) {
      console.error('[leads] contractor names', error.message)
      break
    }
    for (const c of data ?? []) out.set(String(c.id), contractorLabel(c))
  }
  return out
}

export function contractorLabel(c: { company?: string | null; first_name?: string | null; last_name?: string | null; email?: string | null }): string {
  return c.company?.trim() || [c.first_name, c.last_name].filter(Boolean).join(' ').trim() || c.email || 'Contractor'
}

/** A lead as the list and the board show it. */
export interface LeadItem {
  id: string
  name: string
  company: string | null
  email: string | null
  phone: string | null
  location: string | null
  createdAt: string
  /** How long ago it came in ("5h", "3d"), worked out on the server so the page and the browser agree. */
  age: string
  type: LeadType
  source: LeadSource
  /** The page of our site the form was on. */
  sourcePage: string | null
  status: LeadStatus
  interest: string
  owner: OwnerRef | null
  claimedAt: string | null
  quote: LeadQuote | null
  hot: HotFlag[]
  referred: { id: string; name: string } | null
  /** Assigned to the signed-in rep by someone else, not opened yet. */
  notice: boolean
  zoho: boolean
}

export interface BoardColumn {
  key: string
  label: string
  help: string
  /** Leads in this column (all of them, not only the cards sent). */
  count: number
  /** Their quotes added up. */
  value: number
  items: LeadItem[]
  /** A closed stage: moving a card here offers Undo. */
  closed: boolean
}

/** Cards per column sent to the board; the rest are a click away in the list. */
export const BOARD_CAP = 60

const PAGE_SIZE = 50

export interface LeadQuery {
  type: LeadTypeFilter
  status: LeadStatusFilter
  /** Any source when left out. */
  source?: LeadSourceFilter
  /** A scope, or one rep's staff id. Everyone's when left out. */
  owner?: OwnerScope | string
  hot?: boolean
  q?: string
  page: number
  /** The board grouped by stage ignores the status filter: the stages are its columns. The list when left out. */
  board?: BoardGroup | null
  /** The signed-in admin's staff id (for Mine). */
  me?: string | null
  /** leadsMark() as the page read it: a cached copy older than that is read again. */
  mark?: string
  /** The days the leads came in on (store time); none: every day. See getLeads for what follows it. */
  period?: Period
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isOwnerFilter(v: string): boolean {
  return OWNER_SCOPES.some((s) => s.key === v) || UUID_RE.test(v)
}

const hotFirst = (a: LeadItem, b: LeadItem) => Number(b.hot.length > 0) - Number(a.hot.length > 0) || (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0)

/** The leadsMark() the cached leads were read under (this server only). */
let cachedUnder: string | null = null

/**
 * The Leads page's data. `period` picks the days leads came in on:
 *   - the list shows the leads from those days;
 *   - the board shows every open lead (New, Contacted, Qualified, Quoted),
 *     whatever day it came in, since it's the reps' to-do list, and the
 *     leads closed (Won, Lost, Closed, Spam) on those days: a lead from
 *     last month won today shows in Won on Today. Before 058 there's no
 *     record of when a lead was closed, so the day it came in stands in;
 *   - the to-dos count every date: Never followed up (still New), Unclaimed,
 *     Hot, and the leads assigned to you;
 *   - the other numbers (came in, quotes, Zoho) count the days picked.
 * `elsewhere` counts leads that match the same filters and search outside
 * what's shown, so nothing still open (or searched for) is out of sight.
 */
export async function getLeads(query: LeadQuery) {
  const opts = { ...query, source: query.source ?? 'all', owner: query.owner ?? 'all', hot: query.hot ?? false, board: query.board ?? null, me: query.me ?? null }
  // Leads changed since the copy this server holds: read them again, so the page is never older
  // than the mark it carries (LiveRefresh would otherwise not ask again).
  if (opts.mark && opts.mark !== cachedUnder) {
    forget(LEADS_CACHE_KEY)
    forget('lead-quotes')
    cachedUnder = opts.mark
  }
  const [{ rows: every, ready }, quotes, settings, owners, reps] = await Promise.all([allLeads(), leadQuotes(), getLeadSettings(), ownerMap().catch(() => new Map<string, OwnerRef>()), salesReps().catch(() => [] as OwnerRef[])])
  const now = Date.now()
  const referred = ready ? await contractorNames(every.flatMap((r) => (r.referred_contractor_id ? [r.referred_contractor_id] : []))) : new Map<string, string>()

  // The dates (Month to date unless the page picks others) and what of them each view shows.
  const today = dayKey(new Date(now))
  const oldest = every.reduce<string | null>((min, r) => (!min || r.created_at < min ? r.created_at : min), null)
  const firstDay = oldest ? dayKey(oldest) : null
  const window = windowFor(opts.period ?? { key: 'custom', to: today, sinceStart: true }, { today, firstDay })
  const inDates = (r: LeadRow) => !opts.period || inWindow(r.created_at, window)
  // When a lead reached its stage (058's status_changed_at); before that, the day it came in.
  const closedInDates = (r: LeadRow) => !opts.period || inWindow(r.status_changed_at ?? r.created_at, window)
  const inView = (r: LeadRow) =>
    opts.board === null ? inDates(r) : OPEN_STATUSES.includes(leadStatus(r)) || closedInDates(r)
  const rows = every.filter(inView)

  const items = new Map<string, LeadItem>()
  const toItem = (r: LeadRow): LeadItem => {
    let item = items.get(r.id)
    if (item) return item
    const quote = quotes.get(r.id) ?? null
    const ownerId = r.owner_staff_id
    item = {
      id: r.id,
      name: r.name || r.email || 'Unnamed',
      company: r.business_name || quote?.company || null,
      email: r.email,
      phone: r.phone,
      location: r.location,
      createdAt: r.created_at,
      age: ageLabel(r.created_at, now),
      type: leadType(r),
      source: leadSource(r),
      sourcePage: r.source_page,
      status: leadStatus(r),
      interest: leadInterest(r),
      owner: ownerId ? (owners.get(ownerId) ?? { id: ownerId, name: 'Former staff', initials: '?', active: false }) : null,
      claimedAt: r.claimed_at,
      quote,
      hot: hotFlags(r, quote, settings, now),
      referred: r.referred_contractor_id ? { id: r.referred_contractor_id, name: referred.get(r.referred_contractor_id) ?? 'Contractor' } : null,
      notice: Boolean(opts.me && ownerId === opts.me && r.owner_notice_at),
      zoho: Boolean(r.zoho_lead_id),
    }
    items.set(r.id, item)
    return item
  }

  const q = opts.q?.toLowerCase()
  const matches = (r: LeadRow) =>
    // The company and number of its quote too: the staff builder saves the company there.
    !q || [r.name, r.email, r.phone, r.location, r.business_name, r.message, r.rv_make, r.project_type, quotes.get(r.id)?.company, quotes.get(r.id)?.number].some((v) => v?.toLowerCase().includes(q))
  const searched = rows.filter(matches)

  const byType = (t: LeadTypeFilter) => (r: LeadRow) => t === 'all' || leadType(r) === t
  const bySource = (s: LeadSourceFilter) => (r: LeadRow) => s === 'all' || leadSource(r) === s
  const byHot = (r: LeadRow) => !opts.hot || toItem(r).hot.length > 0
  const byStatus = (s: LeadStatusFilter) => (r: LeadRow) =>
    opts.board === 'status' || s === 'all' ? true : s === 'open' ? OPEN_STATUSES.includes(leadStatus(r)) : leadStatus(r) === s
  const byOwner = (o: string) => (r: LeadRow) => {
    if (!ready || o === 'all') return true
    const owner = r.owner_staff_id
    const mine = Boolean(opts.me) && owner === opts.me
    if (o === 'mine') return mine
    if (o === 'mine_open') return mine || !owner
    if (o === 'unclaimed') return !owner
    return owner === o
  }

  const base = searched.filter(bySource(opts.source)).filter(byHot)
  const filtered = base.filter(byType(opts.type)).filter(byStatus(opts.status)).filter(byOwner(opts.owner))
  const dated = every.filter(inDates)
  const untouched = every.filter((r) => leadStatus(r) === 'new')
  const elsewhere = every.filter(
    (r) => !inView(r) && matches(r) && bySource(opts.source)(r) && byHot(r) && byType(opts.type)(r) && byStatus(opts.status)(r) && byOwner(opts.owner)(r),
  ).length

  // The board: one column per stage (every status, whatever the status filter) or per owner.
  let columns: BoardColumn[] = []
  if (opts.board === 'status') {
    columns = statusOptions(ready).map((s) => {
      const inIt = filtered.filter((r) => leadStatus(r) === s.key).map(toItem)
      // Before 058, Closed is how a lead is finished with (Won and Lost come with it).
      const help = !ready && s.key === 'closed' ? 'Finished with: they bought, or they won’t.' : s.help
      return { key: s.key, label: s.label, help, closed: !s.open, ...columnOf(inIt) }
    })
    // Once 058 adds Won and Lost, "Closed" is only for older leads: no column for it once none are left.
    // Before 058 it's the only way to close a lead (other than Spam), so it always shows.
    columns = columns.filter((c) => !ready || c.key !== 'closed' || c.count > 0)
  } else if (opts.board === 'owner') {
    // Only the columns the "whose leads" choice shows: Mine + unclaimed is Unclaimed and your own
    // column, not every other rep's column standing empty.
    const scope = opts.owner
    const showUnclaimed = !ready || scope === 'all' || scope === 'unclaimed' || scope === 'mine_open'
    const showRep = (id: string) => scope === 'all' || ((scope === 'mine' || scope === 'mine_open') && id === opts.me) || scope === id
    if (showUnclaimed) {
      const unclaimed = filtered.filter((r) => !r.owner_staff_id).map(toItem)
      columns.push({ key: 'unclaimed', label: 'Unclaimed', help: 'Nobody is working these yet. A Sales rep can claim one, or an admin can assign it.', closed: false, ...columnOf(unclaimed) })
    }
    const ids = [...reps.map((r) => r.id), ...new Set(filtered.flatMap((r) => (r.owner_staff_id && !reps.some((x) => x.id === r.owner_staff_id) ? [r.owner_staff_id] : [])))].filter(showRep)
    for (const id of ids) {
      const ref = owners.get(id) ?? { id, name: 'Former staff', initials: '?', active: false }
      const inIt = filtered.filter((r) => r.owner_staff_id === id).map(toItem)
      columns.push({
        key: id,
        label: ref.name,
        help: ref.active ? `Leads ${ref.name} is working.` : `${ref.name} is no longer an active Sales rep. Reassign these leads to someone who is.`,
        closed: false,
        ...columnOf(inIt),
      })
    }
  }

  return {
    ready,
    settings,
    reps,
    rows: filtered.slice((opts.page - 1) * PAGE_SIZE, opts.page * PAGE_SIZE).map(toItem),
    total: filtered.length,
    /** Leads matching the same filters and search outside what's shown (other dates). */
    elsewhere,
    window,
    firstDay,
    pages: Math.max(1, Math.ceil(filtered.length / PAGE_SIZE)),
    columns,
    typeCounts: Object.fromEntries(
      LEAD_TYPES.map((t) => [t.key, base.filter(byType(t.key)).filter(byStatus(opts.status)).filter(byOwner(opts.owner)).length]),
    ) as Record<LeadTypeFilter, number>,
    statusCounts: Object.fromEntries(
      LEAD_STATUS_FILTERS.map((s) => [
        s.key,
        base
          .filter(byType(opts.type))
          .filter(byOwner(opts.owner))
          .filter((r) => (s.key === 'all' ? true : s.key === 'open' ? OPEN_STATUSES.includes(leadStatus(r)) : leadStatus(r) === s.key)).length,
      ]),
    ) as Record<LeadStatusFilter, number>,
    scopeCounts: Object.fromEntries(OWNER_SCOPES.map((s) => [s.key, base.filter(byType(opts.type)).filter(byStatus(opts.status)).filter(byOwner(s.key)).length])) as Record<OwnerScope, number>,
    /** Leads assigned to the signed-in rep that they haven't opened yet. */
    notices: ready && opts.me ? every.filter((r) => r.owner_staff_id === opts.me && r.owner_notice_at).map(toItem) : [],
    summary: {
      // The days picked:
      total: dated.length,
      quotes: dated.filter((r) => leadType(r) === 'quote').length,
      business: dated.filter((r) => leadType(r) === 'business').length,
      inZoho: dated.filter((r) => r.zoho_lead_id).length,
      // To-dos, every date:
      untouched: untouched.length,
      untouchedElsewhere: opts.period ? untouched.filter((r) => !inDates(r)).length : 0,
      unclaimed: ready ? every.filter((r) => !r.owner_staff_id && OPEN_STATUSES.includes(leadStatus(r))).length : 0,
      hot: every.filter((r) => toItem(r).hot.length > 0).length,
    },
  }
}

function columnOf(list: LeadItem[]): Pick<BoardColumn, 'count' | 'value' | 'items'> {
  return {
    count: list.length,
    value: list.reduce((sum, l) => sum + quoteValue(l.quote), 0),
    items: [...list].sort(hotFirst).slice(0, BOARD_CAP),
  }
}

export interface LeadEvent {
  id: number
  at: string
  kind: 'claim' | 'release' | 'assign' | 'reassign' | 'unassign' | 'status' | 'referral' | string
  actorEmail: string | null
  actorName: string | null
  fromName: string | null
  toName: string | null
  toStaffId: string | null
  detail: Record<string, unknown> | null
}

/** A lead's history (lead_events), newest first. Empty before migration 058. */
export async function leadEvents(id: string): Promise<LeadEvent[]> {
  const { data, error } = await createAdminClient()
    .from('lead_events')
    .select('id, at, kind, actor_email, actor_name, from_name, to_name, to_staff_id, detail')
    .eq('lead_id', id)
    .order('at', { ascending: false })
    .order('id', { ascending: false })
    .limit(200)
  if (error) {
    if (!isNotMigrated(error)) console.error('[leads] history', error.message)
    return []
  }
  return (data ?? []).map((e) => ({
    id: Number(e.id),
    at: String(e.at),
    kind: String(e.kind),
    actorEmail: (e.actor_email as string | null) ?? null,
    actorName: (e.actor_name as string | null) ?? null,
    fromName: (e.from_name as string | null) ?? null,
    toName: (e.to_name as string | null) ?? null,
    toStaffId: (e.to_staff_id as string | null) ?? null,
    detail: (e.detail as Record<string, unknown> | null) ?? null,
  }))
}

export interface LeadQuoteRow extends LeadQuote {
  created_at: string
  /** Open, with its price lock still running. */
  locked: boolean
}

export const getLead = cache(async (id: string) => {
  if (!UUID_RE.test(id)) return null
  const supabase = createAdminClient()
  let ready = true
  let { data, error } = await supabase.from('leads').select(`${LEAD_COLS}, ${OWNER_COLS}`).eq('id', id).maybeSingle<LeadRow>()
  if (error && missingOwnerColumns(error.message)) {
    ready = false
    ;({ data, error } = await supabase.from('leads').select(LEAD_COLS).eq('id', id).maybeSingle<LeadRow>())
    if (data) data = { ...data, ...NO_OWNER }
  }
  if (error) throw new Error(`leads: ${error.message}`)
  if (!data) return null
  const email = data.email?.toLowerCase()
  const [customer, owners, settings, events, quotesRes, referredName] = await Promise.all([
    email ? allCustomers().then((all) => all.find((c) => c.email?.toLowerCase() === email) ?? null) : Promise.resolve(null),
    ownerMap().catch(() => new Map<string, OwnerRef>()),
    getLeadSettings(),
    ready ? leadEvents(id) : Promise.resolve([] as LeadEvent[]),
    supabase.from('quotes').select('id, number, total, status, handoff, expires_at, created_at, company').eq('lead_id', id).order('created_at', { ascending: false }),
    data.referred_contractor_id ? contractorNames([data.referred_contractor_id]).then((m) => m.get(data!.referred_contractor_id!) ?? 'Contractor') : Promise.resolve(null),
  ])
  const now = Date.now()
  const rawQuotes = (quotesRes.data ?? []) as Omit<LeadQuoteRow, 'locked' | 'asked_at'>[]
  const asked = rawQuotes.length ? await specialistRequests(rawQuotes.map((q) => q.id)) : new Map<string, string>()
  const quotes: LeadQuoteRow[] = rawQuotes.map((q) => ({
    ...q,
    total: Number(q.total) || 0,
    locked: ACTIVE_QUOTE.includes(q.status) && Date.parse(q.expires_at) > now,
    asked_at: asked.get(q.id) ?? null,
  }))
  const main = [...quotes].sort((a, b) => quoteRank(b.status) - quoteRank(a.status))[0] ?? null
  const owner = data.owner_staff_id ? (owners.get(data.owner_staff_id) ?? { id: data.owner_staff_id, name: 'Former staff', initials: '?', active: false }) : null
  return {
    lead: data,
    ready,
    customer,
    owner,
    quotes,
    hot: hotFlags(data, main, settings, now),
    /** The quote the flags and the board go by. */
    mainQuoteId: main?.id ?? null,
    settings,
    events,
    referred: data.referred_contractor_id ? { id: data.referred_contractor_id, name: referredName ?? 'Contractor' } : null,
  }
})

/**
 * A short value that changes when the leads do: the newest history line (a
 * claim, an assignment, a move), the newest lead, and the newest change to a
 * lead's quote. Open Leads pages ask for it every half minute (LiveRefresh)
 * and reload only when it has changed, instead of reading every lead each
 * time. Three one-row reads; before 058 the history part is simply missing.
 */
export async function leadsMark(): Promise<string> {
  const db = createAdminClient()
  const [events, newest, quote, asked] = await Promise.all([
    db.from('lead_events').select('id').order('id', { ascending: false }).limit(1),
    db.from('leads').select('id').order('created_at', { ascending: false }).limit(1),
    db.from('quotes').select('updated_at').not('lead_id', 'is', null).order('updated_at', { ascending: false }).limit(1),
    // A buyer asking again on a quote already with staff doesn't change the quote itself.
    db.from('quote_events').select('id').eq('kind', 'handoff').order('id', { ascending: false }).limit(1),
  ])
  const first = (r: { data: unknown[] | null }, key: string) => String((r.data?.[0] as Record<string, unknown> | undefined)?.[key] ?? '-')
  return [first(events, 'id'), first(newest, 'id'), first(quote, 'updated_at'), first(asked, 'id')].join('|')
}

/** How many leads someone else assigned to this rep that they haven't opened (the Leads badge in the sidebar). */
export function countLeadNotices(staffId: string): Promise<number> {
  return memo(`lead-notices:${staffId}`, 20_000, async () => {
    // The rows, not a HEAD count: a failed HEAD request carries no error code, and before 058
    // this has to be told apart (a missing column) from a real failure.
    const { data, error } = await createAdminClient()
      .from('leads')
      .select('id')
      .eq('owner_staff_id', staffId)
      .not('owner_notice_at', 'is', null)
      .limit(100)
    if (error) {
      if (!isNotMigrated(error)) console.error('[leads] notice count', error.message)
      return 0
    }
    return data?.length ?? 0
  })
}

export type { LeadSettings }
