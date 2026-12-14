/**
 * Lead statuses (the pipeline stages), sources, owner scopes and hot flags:
 * the plain parts of Leads that the board in the browser needs too. No
 * server imports. The data is in ./leads, the writes in ./lead-actions.
 *
 * Migration 058 adds Quoted, Won and Lost to the five statuses leads had
 * (New, Contacted, Qualified, Closed, Spam). "Closed" didn't say whether the
 * lead bought, and there was no step for "we sent them a price", which is
 * most of what the sales team does. Closed stays for the leads already marked
 * closed. Until 058 is applied only the five old ones can be picked.
 */

export interface LeadStage {
  key: string
  label: string
  /** Still being worked: the "Open" filter and the open pipeline. */
  open: boolean
  /** Added by migration 058: not accepted by the database before it. */
  added?: boolean
  /** What the stage means, for its "?" on the board. */
  help: string
}

export const LEAD_STATUSES = [
  { key: 'new', label: 'New', open: true, help: 'Nobody has followed up yet. Claim it and get in touch.' },
  { key: 'contacted', label: 'Contacted', open: true, help: 'Someone has reached them by phone, email or text.' },
  { key: 'qualified', label: 'Qualified', open: true, help: 'A real buyer: the right product for their roof, and ready to buy soon.' },
  { key: 'quoted', label: 'Quoted', open: true, added: true, help: 'They have a price from us, and we’re waiting to hear back.' },
  { key: 'won', label: 'Won', open: false, added: true, help: 'They ordered. Nice work.' },
  { key: 'lost', label: 'Lost', open: false, added: true, help: 'They won’t buy from us this time.' },
  { key: 'closed', label: 'Closed', open: false, help: 'Marked closed before Won and Lost existed. Only older leads are here.' },
  { key: 'spam', label: 'Spam', open: false, help: 'Junk: not a real person, or not a real question.' },
] as const satisfies readonly LeadStage[]

export type LeadStatus = (typeof LEAD_STATUSES)[number]['key']

export const OPEN_STATUSES: readonly LeadStatus[] = LEAD_STATUSES.filter((s) => s.open).map((s) => s.key)

/** Moving a lead here takes it out of the open pipeline: the board offers Undo. */
export function isClosedStatus(status: string): boolean {
  return !OPEN_STATUSES.includes(status as LeadStatus)
}

/** The statuses that can be picked: all of them once 058 is applied, the five old ones before. */
export function statusOptions(ready: boolean): readonly LeadStage[] {
  return ready ? LEAD_STATUSES : LEAD_STATUSES.filter((s) => !('added' in s && s.added))
}

/**
 * The statuses Applications (dealer inquiries) offers: the five it always had,
 * plus the one a lead is in when someone moved it to Quoted, Won or Lost on
 * Leads, so the menu still shows where it is.
 */
export function applicationStatusOptions(current: string): readonly LeadStage[] {
  return LEAD_STATUSES.filter((s) => !('added' in s && s.added) || s.key === current)
}

export function statusLabel(status: string | null | undefined): string {
  return LEAD_STATUSES.find((s) => s.key === status)?.label ?? 'New'
}

export const LEAD_TYPES = [
  { key: 'all', label: 'All leads' },
  { key: 'quote', label: 'Purchase quotes' },
  { key: 'business', label: 'Dealer / partner' },
  { key: 'contact', label: 'Contact' },
] as const
export type LeadTypeFilter = (typeof LEAD_TYPES)[number]['key']
export type LeadType = Exclude<LeadTypeFilter, 'all'>

export const LEAD_STATUS_FILTERS = [{ key: 'open', label: 'Open' }, { key: 'all', label: 'Any status' }, ...LEAD_STATUSES.map(({ key, label }) => ({ key, label }))] as const
export type LeadStatusFilter = (typeof LEAD_STATUS_FILTERS)[number]['key']

/** Where a lead came from. */
export const LEAD_SOURCES = [
  { key: 'all', label: 'Any source' },
  { key: 'builder', label: 'Website quote builder' },
  { key: 'staff', label: 'Staff quote (phone)' },
  { key: 'manual', label: 'Added by staff' },
  { key: 'dealer', label: 'Contractor’s page' },
  { key: 'form', label: 'Website form' },
] as const
export type LeadSourceFilter = (typeof LEAD_SOURCES)[number]['key']
export type LeadSource = Exclude<LeadSourceFilter, 'all'>

/** The page the staff quote builder saves its leads from (src/lib/quotes/admin-create.ts). */
export const STAFF_QUOTE_PAGE = '/portal/admin/quotes/new/'

export function leadSource(r: { source_page: string | null; contractor_id: string | null }): LeadSource {
  if (r.contractor_id) return 'dealer'
  const page = (r.source_page ?? '').replace(/\/?$/, '/')
  if (page === STAFF_QUOTE_PAGE) return 'staff'
  if (page === '/portal/admin/leads/new/' || page === '/portal/admin/live/') return 'manual'
  if (page === '/quote/') return 'builder'
  return 'form'
}

export const SOURCE_LABEL: Record<LeadSource, string> = {
  builder: 'Quote builder',
  staff: 'Staff quote',
  manual: 'Added by staff',
  dealer: 'Contractor page',
  form: 'Website form',
}

/**
 * Whose leads: a Sales rep starts on their own plus the unclaimed ones. A
 * staff id (one rep's leads) is also accepted as the `owner` filter.
 */
export const OWNER_SCOPES = [
  { key: 'mine_open', label: 'Mine + unclaimed' },
  { key: 'mine', label: 'Mine' },
  { key: 'unclaimed', label: 'Unclaimed' },
  { key: 'all', label: 'Everyone' },
] as const
export type OwnerScope = (typeof OWNER_SCOPES)[number]['key']

export const LEAD_VIEWS = [
  { key: 'board', label: 'Board' },
  { key: 'list', label: 'List' },
] as const
export type LeadView = (typeof LEAD_VIEWS)[number]['key']

export const BOARD_GROUPS = [
  { key: 'status', label: 'Stage' },
  { key: 'owner', label: 'Owner' },
] as const
export type BoardGroup = (typeof BOARD_GROUPS)[number]['key']

// ─── Hot leads ───

export type HotFlag = 'call' | 'big' | 'expiring'

export interface HotSettings {
  /** The buyer asked to talk to someone. */
  hotWantsCall: boolean
  /** An open quote of at least this much; 0 = off. */
  hotQuoteOver: number
  /** An open quote whose price lock ends within this many hours; 0 = off. */
  hotExpiringHours: number
}

export const HOT_LABEL: Record<HotFlag, string> = {
  call: 'Wants a call',
  big: 'Big quote',
  expiring: 'Price lock ending',
}

/** The quote a lead's card shows: its newest open one, else its newest. */
export interface LeadQuote {
  id: string
  number: string
  total: number
  status: string
  handoff: string | null
  expires_at: string
  /** When the buyer last asked for someone to call ("Talk to a specialist"), if they did. */
  asked_at?: string | null
  /** The company typed on the quote (the staff builder saves it there, not on the lead). */
  company?: string | null
}

const ACTIVE_QUOTE = ['open', 'checkout']

/** What a lead's quote adds to its column's total: live and ordered quotes count, lost and cancelled ones don't. */
export function quoteValue(quote: LeadQuote | null | undefined): number {
  return quote && (ACTIVE_QUOTE.includes(quote.status) || quote.status === 'ordered') ? quote.total : 0
}

/** The line the quote builders add to a lead's message when the buyer asked for a rep to call (src/lib/quotes/public.ts). */
const WANTS_CALL = /Wants a sales rep to call\./

/**
 * Why a lead stands out, for leads still being worked:
 *   - the buyer asked for a call and nobody has answered it yet. The request
 *     is "Talk to a specialist" on their open quote (when they pressed it), or
 *     "Speak to a sales rep" when the quote was saved (when the lead came in).
 *     It is answered when someone presses "Called them", or moves the lead on
 *     to another stage after the request (a quote staff built is already
 *     Quoted when the buyer asks, so that stage doesn't answer it);
 *   - a big open quote;
 *   - an open quote whose price lock ends soon.
 */
export function hotFlags(
  lead: { status: string | null; message: string | null; created_at?: string | null; status_changed_at?: string | null; called_at?: string | null },
  quote: LeadQuote | null,
  settings: HotSettings,
  now = Date.now(),
): HotFlag[] {
  if (isClosedStatus(lead.status ?? 'new')) return []
  const flags: HotFlag[] = []
  const active = quote && ACTIVE_QUOTE.includes(quote.status) ? quote : null
  if (settings.hotWantsCall && callRequested(lead, active)) flags.push('call')
  if (active && settings.hotQuoteOver > 0 && active.total >= settings.hotQuoteOver) flags.push('big')
  if (active && settings.hotExpiringHours > 0) {
    const left = Date.parse(active.expires_at) - now
    if (left > 0 && left <= settings.hotExpiringHours * 3_600_000) flags.push('expiring')
  }
  return flags
}

/** A request for a call that nobody has answered yet (see hotFlags). */
function callRequested(
  lead: { status: string | null; message: string | null; created_at?: string | null; status_changed_at?: string | null; called_at?: string | null },
  active: LeadQuote | null,
): boolean {
  const time = (iso: string | null | undefined) => (iso ? Date.parse(iso) || 0 : 0)
  const came = time(lead.created_at)
  const asked = Math.max(
    active?.handoff === 'specialist' ? time(active.asked_at) || came : -1,
    WANTS_CALL.test(lead.message ?? '') ? came : -1,
  )
  if (asked < 0) return false
  // Moving a lead back to New means nobody has reached them: only another stage answers. A lead
  // moved on before stage times were kept (migration 058) counts as answered.
  const isNew = (lead.status ?? 'new') === 'new'
  const stage = isNew ? -1 : lead.status_changed_at ? time(lead.status_changed_at) : Number.POSITIVE_INFINITY
  return asked > Math.max(time(lead.called_at) || -1, stage)
}

// ─── People ───

/** "Mike Ward" → "MW", "amber" → "AM". */
export function initials(name: string | null | undefined): string {
  const words = String(name ?? '')
    .replace(/@.*$/, '')
    .split(/[\s._-]+/)
    .filter(Boolean)
  if (!words.length) return '?'
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return (words[0][0] + words[words.length - 1][0]).toUpperCase()
}

/** A lead owner as the pages show them. */
export interface OwnerRef {
  id: string
  name: string
  initials: string
  /** Still an active Sales rep (an owner can be left over from a login that was turned off). */
  active: boolean
}

/** "Lead age": 45m, 5h, 3d, 7w. */
export function ageLabel(iso: string, now = Date.now()): string {
  const mins = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000))
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  if (hours < 48) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 60) return `${days}d`
  return `${Math.floor(days / 7)}w`
}

// ─── History ───

/** One line of a lead's history (lead_events), in plain words: "Jordan assigned it to Amber Zep". */
export function describeLeadEvent(e: {
  kind: string
  actorName: string | null
  actorEmail: string | null
  fromName: string | null
  toName: string | null
  detail: Record<string, unknown> | null
}): string {
  const who = e.actorName || e.actorEmail || 'Someone'
  const from = e.fromName || 'someone'
  const to = e.toName || 'someone'
  const d = e.detail ?? {}
  switch (e.kind) {
    case 'claim':
      return `${who} claimed it`
    case 'release':
      return `${who} released it: it’s unclaimed again`
    case 'assign':
      return `${who} assigned it to ${to}`
    case 'reassign':
      return `${who} moved it from ${from} to ${to}`
    case 'unassign':
      return `${who} took it off ${from}: it’s unclaimed again`
    case 'status':
      return `${who} moved it from ${statusLabel(String(d.from ?? 'new'))} to ${statusLabel(String(d.to ?? 'new'))}`
    case 'called':
      return `${who} called them back`
    case 'referral': {
      const was = typeof d.from_name === 'string' && d.from_name ? d.from_name : null
      const now = typeof d.to_name === 'string' && d.to_name ? d.to_name : null
      if (now && was) return `${who} changed the contractor it was referred to, from ${was} to ${now}`
      if (now) return `${who} referred it to ${now}`
      return `${who} cleared the contractor it was referred to${was ? ` (${was})` : ''}`
    }
    default:
      return `${who} changed it`
  }
}
