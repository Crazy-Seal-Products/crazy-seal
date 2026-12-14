import { createAdminClient } from '@/lib/supabase/admin'
import { isMissingTable } from '@/lib/portal/admin/permissions'
import { dayKey, dayStartIso } from '@/lib/portal/admin/format'
import { shiftDay, type Window } from '@/lib/portal/admin/ranges'
import { BOARD_STAGES, PAGE_SIZE, isClosedStage, type Findings, type ProspectStage } from './stages'
import { FREE_MAIL } from './parse'

/**
 * Reading prospects for Admin > Marketing > Prospects (tables from migration 069). Everything is
 * filtered, counted and paged in the database: the list has about 63,000 companies and 153,000
 * contacts, so nothing here reads a whole table. Contacts are only read for one company's page.
 */

/** A company as the lists, the queue and the board show it. */
export interface ProspectRow {
  id: number
  name: string
  city: string | null
  state: string | null
  state_guessed: boolean
  website: string | null
  domain: string | null
  phone: string | null
  category: string | null
  employees: number | null
  fit: 'strong' | 'possible' | 'unlikely'
  fit_score: number
  fit_reasons: string[]
  stage: ProspectStage
  stage_at: string | null
  verdict: string | null
  not_fit_reason: string | null
  check_again_on: string | null
  last_checked_at: string | null
  last_checked_by: string | null
  checks_count: number
  contacts_count: number
  people_count: number
  decision_makers: number
  top_contact_name: string | null
  top_contact_title: string | null
  do_not_contact: boolean
  contractor_id: string | null
  claimed_by_email: string | null
  claimed_by_name: string | null
  claimed_until: string | null
}

const ROW_COLUMNS =
  'id, name, city, state, state_guessed, website, domain, phone, category, employees, fit, fit_score, fit_reasons, stage, stage_at, verdict, not_fit_reason, check_again_on, last_checked_at, last_checked_by, checks_count, contacts_count, people_count, decision_makers, top_contact_name, top_contact_title, do_not_contact, contractor_id, claimed_by_email, claimed_by_name, claimed_until'

/** The page's dates as the instants they start and end (store time): [from, to). */
export function windowBounds(w: Pick<Window, 'from' | 'to'>): { from: string; to: string } {
  return { from: dayStartIso(w.from), to: dayStartIso(shiftDay(w.to, 1)) }
}

export interface ProspectSummary {
  ready: boolean
  total: number
  /** The research queue: Not checked, not do not contact, not already a contractor. */
  queue: number
  stages: Partial<Record<ProspectStage, number>>
  /** Not checked yet, by fit. */
  fits: Partial<Record<'strong' | 'possible' | 'unlikely', number>>
  strongNew: number
  checkAgainDue: number
  contractors: number
  /** On the dates picked: research entries, the companies they were about, and their verdicts. */
  checked: number
  companiesChecked: number
  foundGood: number
  foundNotFit: number
  /** Companies moved to each stage on the dates picked, each counted once. */
  movedTo: Partial<Record<ProspectStage, number>>
  /** Companies in Won now that got there on the dates picked (the Board's Won column). */
  won: number
  /** The first day anything happened here: the first research saved, or the list's first load. */
  firstDay: string | null
  byPerson: { name: string; n: number }[]
  /** Strong companies not checked yet, by state (the top 8). */
  states: { state: string; n: number }[]
  /** Every state the list has a company in, for the filter. */
  stateList: string[]
  /** When the list was last loaded, and its name. */
  importedAt: string | null
  importBatch: string | null
}

const EMPTY: ProspectSummary = {
  ready: false,
  total: 0,
  queue: 0,
  stages: {},
  fits: {},
  strongNew: 0,
  checkAgainDue: 0,
  contractors: 0,
  checked: 0,
  companiesChecked: 0,
  foundGood: 0,
  foundNotFit: 0,
  movedTo: {},
  won: 0,
  firstDay: null,
  byPerson: [],
  states: [],
  stateList: [],
  importedAt: null,
  importBatch: null,
}

/** Every count the page shows, in one trip (prospect_summary), plus when the list was loaded. */
export async function getProspectSummary(w: Pick<Window, 'from' | 'to'>): Promise<ProspectSummary> {
  const db = createAdminClient()
  const { from, to } = windowBounds(w)
  const [{ data, error }, latest] = await Promise.all([
    db.rpc('prospect_summary', { p_from: from, p_to: to, p_today: dayKey(new Date()) }),
    db.from('prospects').select('imported_at, import_batch').order('imported_at', { ascending: false }).limit(1).maybeSingle(),
  ])
  if (error) {
    if (isMissingTable(error) || error.code === 'PGRST202' || error.code === '42883') return EMPTY
    throw new Error(`prospect_summary: ${error.message}`)
  }
  const s = (data ?? {}) as Record<string, unknown>
  const n = (v: unknown) => Number(v ?? 0) || 0
  return {
    ready: true,
    total: n(s.total),
    queue: n(s.queue),
    stages: (s.stages ?? {}) as ProspectSummary['stages'],
    fits: (s.fits ?? {}) as ProspectSummary['fits'],
    strongNew: n(s.strong_new),
    checkAgainDue: n(s.check_again_due),
    contractors: n(s.contractors),
    checked: n(s.checked),
    companiesChecked: n(s.companies_checked),
    foundGood: n(s.found_good),
    foundNotFit: n(s.found_not_fit),
    movedTo: (s.moved_to ?? {}) as ProspectSummary['movedTo'],
    won: n(s.won),
    firstDay: [s.first_log_at, s.first_imported_at].filter((v): v is string => typeof v === 'string').map((v) => dayKey(v)).sort()[0] ?? null,
    byPerson: ((s.by_person ?? []) as { name: string; n: number }[]).map((p) => ({ name: String(p.name ?? ''), n: n(p.n) })),
    states: ((s.states ?? []) as { state: string; n: number }[]).map((p) => ({ state: String(p.state), n: n(p.n) })),
    stateList: ((s.state_list ?? []) as string[]).map(String),
    importedAt: (latest.data?.imported_at as string | undefined) ?? null,
    importBatch: (latest.data?.import_batch as string | undefined) ?? null,
  }
}

export interface ListFilters {
  /** 'queue': the research queue (Not checked, not marked do not contact, not already a contractor). */
  tab: 'queue' | 'all'
  stage?: ProspectStage | ''
  fit?: 'strong' | 'possible' | 'unlikely' | ''
  state?: string
  /** At least this many staff. */
  size?: number | null
  /** 'decision': has an owner, president or VP among its contacts. */
  people?: 'decision' | ''
  /** 'never', 'checked', 'stale' (over a year ago) or 'again' (Need more info, check-again day reached). */
  checked?: 'never' | 'checked' | 'stale' | 'again' | ''
  q?: string
  sort?: 'fit' | 'name' | 'checked' | 'size'
  page: number
}

/** Search words safe to put in a PostgREST filter: letters, digits, spaces and a few marks. */
export function searchTerm(q: string | undefined): string {
  const text = (q ?? '').toLowerCase().replace(/[’‘`´]/g, "'").trim()
  // A phone number however it's typed ("(626) 856-2076", "626.856.2076", "+1 626…"): the digits, as stored.
  if (/^[\d\s().+-]{7,}$/.test(text)) {
    const digits = text.replace(/\D/g, '')
    return digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits
  }
  return text
    .replace(/[^a-z0-9@.\-' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
}

/** The search's words: each must appear. A word of digits and dashes ("856-2076") is matched as its digits. */
function searchWords(q: string | undefined): string[] {
  return searchTerm(q)
    .split(' ')
    .filter(Boolean)
    .slice(0, 5)
    .map((w) => (/^[\d.-]+$/.test(w) && /\d{3}/.test(w) ? w.replace(/\D/g, '') : w))
}

/** A page past the end (PostgREST's PGRST103, after the list shrank): the last page instead. */
async function lastPageInstead<T>(
  run: (page: number) => PromiseLike<{ data: unknown; count: number | null; error: { code?: string; message: string } | null }>,
  page: number,
  label: string,
): Promise<{ rows: T[]; total: number; page: number }> {
  let r = await run(page)
  if (r.error?.code === 'PGRST103' && page > 1) {
    const total = (await run(1)).count ?? 0
    page = Math.max(1, Math.ceil(total / PAGE_SIZE))
    r = await run(page)
  }
  if (r.error) throw new Error(`${label}: ${r.error.message}`)
  return { rows: (r.data ?? []) as T[], total: r.count ?? 0, page }
}

export async function getProspectList(f: ListFilters): Promise<{ rows: ProspectRow[]; total: number; page: number }> {
  return lastPageInstead<ProspectRow>((page) => prospectQuery(f, page), Math.max(1, f.page), 'prospects')
}

function prospectQuery(f: ListFilters, page: number) {
  const db = createAdminClient()
  let query = db.from('prospects').select(ROW_COLUMNS, { count: 'exact' })
  if (f.tab === 'queue') {
    query = query.eq('stage', 'new').eq('do_not_contact', false).is('contractor_id', null)
  } else if (f.stage) {
    query = query.eq('stage', f.stage)
  }
  if (f.fit) query = query.eq('fit', f.fit)
  if (f.state) query = query.eq('state', f.state)
  if (f.size) query = query.gte('employees', f.size)
  if (f.people === 'decision') query = query.gt('decision_makers', 0)
  if (f.checked === 'never') query = query.is('last_checked_at', null)
  if (f.checked === 'checked') query = query.not('last_checked_at', 'is', null)
  if (f.checked === 'stale') query = query.lt('last_checked_at', new Date(Date.now() - 365 * 86_400_000).toISOString())
  if (f.checked === 'again') query = query.eq('stage', 'researching').lte('check_again_on', dayKey(new Date()))
  // Every word must appear (in the name, website, town, state, ZIP, phone, or a contact's name or email).
  for (const word of searchWords(f.q)) query = query.ilike('search', `%${word}%`)
  const sort = f.sort ?? 'fit'
  if (sort === 'name') query = query.order('name', { ascending: true })
  else if (sort === 'checked') query = query.order('last_checked_at', { ascending: false, nullsFirst: false })
  else if (sort === 'size') query = query.order('employees', { ascending: false, nullsFirst: false })
  query = query.order('fit_score', { ascending: false }).order('id', { ascending: true })
  const start = (page - 1) * PAGE_SIZE
  return query.range(start, start + PAGE_SIZE - 1)
}

export interface BoardColumn {
  stage: ProspectStage
  items: ProspectRow[]
  /** How many are in the stage (open stages: every date; Won and Not a fit: moved there on the dates picked). */
  total: number
}

/** Cards per column: the newest moves; "See all" lists the rest. */
export const BOARD_CARDS = 40

/**
 * The board: every stage but Not checked. The open stages show every company in them, whatever
 * the date; Won and Not a fit show the companies moved there on the dates picked.
 */
export async function getProspectBoard(f: { window: Pick<Window, 'from' | 'to'>; fit?: string; state?: string; q?: string }): Promise<BoardColumn[]> {
  const db = createAdminClient()
  const { from, to } = windowBounds(f.window)
  return Promise.all(
    BOARD_STAGES.map(async (stage) => {
      let query = db.from('prospects').select(ROW_COLUMNS, { count: 'exact' }).eq('stage', stage)
      if (isClosedStage(stage)) query = query.gte('stage_at', from).lt('stage_at', to)
      if (f.fit) query = query.eq('fit', f.fit)
      if (f.state) query = query.eq('state', f.state)
      for (const word of searchWords(f.q)) query = query.ilike('search', `%${word}%`)
      const { data, count, error } = await query.order('stage_at', { ascending: false, nullsFirst: false }).order('id').limit(BOARD_CARDS)
      if (error) throw new Error(`prospects board: ${error.message}`)
      return { stage, items: (data ?? []) as unknown as ProspectRow[], total: count ?? 0 }
    }),
  )
}

export interface LogEntry {
  id: number
  prospect_id: number
  kind: 'research' | 'stage' | 'note'
  at: string
  author_email: string
  author_name: string
  checked: string[]
  findings: Findings
  verdict: string | null
  not_fit_reason: string | null
  employees: number | null
  linkedin_url: string | null
  notes: string | null
  proof_url: string | null
  check_again_on: string | null
  stage_from: string | null
  stage_to: string | null
}

const LOG_COLUMNS = 'id, prospect_id, kind, at, author_email, author_name, checked, findings, verdict, not_fit_reason, employees, linkedin_url, notes, proof_url, check_again_on, stage_from, stage_to'

/** Research entries on the dates picked, newest first, with the company each is about. */
export async function getResearchLog(f: {
  window: Pick<Window, 'from' | 'to'>
  verdict?: string
  page: number
}): Promise<{ rows: (LogEntry & { company: { name: string; city: string | null; state: string | null } | null })[]; total: number; page: number }> {
  const db = createAdminClient()
  const { from, to } = windowBounds(f.window)
  const run = (page: number) => {
    let query = db.from('prospect_log').select(`${LOG_COLUMNS}, prospects(name, city, state)`, { count: 'exact' }).eq('kind', 'research').gte('at', from).lt('at', to)
    if (f.verdict) query = query.eq('verdict', f.verdict)
    const start = (page - 1) * PAGE_SIZE
    return query.order('at', { ascending: false }).order('id', { ascending: false }).range(start, start + PAGE_SIZE - 1)
  }
  const r = await lastPageInstead<LogEntry & { prospects: { name: string; city: string | null; state: string | null } | null }>(run, Math.max(1, f.page), 'prospect_log')
  return { ...r, rows: r.rows.map(({ prospects, ...entry }) => ({ ...entry, company: prospects ?? null })) }
}

export interface ProspectContact {
  id: number
  full_name: string | null
  position: string | null
  level: number | null
  email: string | null
  email_kind: 'work' | 'shared' | 'personal' | null
  linkedin_url: string | null
  linkedin_match: string | null
  source: string | null
  rank: number
}

export interface ProspectDetail extends ProspectRow {
  place_id: string
  services: string[]
  primary_service: string | null
  address: string | null
  zip: string | null
  rating: number | null
  reviews: number | null
  latitude: number | null
  longitude: number | null
  employees_source: 'list' | 'research'
  linkedin_url: string | null
  findings: Findings
  linkedin_count: number
  emails_count: number
  import_batch: string
  imported_at: string
}

export interface ProspectPage {
  prospect: ProspectDetail
  contacts: ProspectContact[]
  log: LogEntry[]
  /** Other places on the list with the same website: other offices of the same company. */
  siblings: Pick<ProspectRow, 'id' | 'name' | 'city' | 'state' | 'stage'>[]
  contractor: { id: string; name: string } | null
}

/** One company with its contacts (best first), its history (newest first) and its other offices. */
export async function getProspect(id: number): Promise<ProspectPage | null> {
  const db = createAdminClient()
  const { data, error } = await db.from('prospects').select('*').eq('id', id).maybeSingle()
  if (error) throw new Error(`prospect: ${error.message}`)
  if (!data) return null
  const prospect = data as unknown as ProspectDetail
  const sameSite = prospect.domain && !FREE_MAIL.has(prospect.domain) && !/(facebook|yelp|google|business\.site|wixsite|square\.site|godaddysites)/.test(prospect.domain)
  const [contacts, log, siblings, contractor] = await Promise.all([
    db.from('prospect_contacts').select('id, full_name, position, level, email, email_kind, linkedin_url, linkedin_match, source, rank').eq('prospect_id', id).order('rank').limit(500),
    db.from('prospect_log').select(LOG_COLUMNS).eq('prospect_id', id).order('at', { ascending: false }).order('id', { ascending: false }).limit(200),
    sameSite
      ? db.from('prospects').select('id, name, city, state, stage').eq('domain', prospect.domain!).neq('id', id).order('name').limit(12)
      : Promise.resolve({ data: [], error: null }),
    prospect.contractor_id ? db.from('contractors').select('id, company').eq('id', prospect.contractor_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ])
  for (const r of [contacts, log, siblings]) if (r.error) throw new Error(`prospect: ${r.error.message}`)
  const k = contractor.data as { id: string; company: string | null } | null
  return {
    prospect,
    contacts: (contacts.data ?? []) as unknown as ProspectContact[],
    log: (log.data ?? []) as unknown as LogEntry[],
    siblings: (siblings.data ?? []) as unknown as ProspectPage['siblings'],
    contractor: k ? { id: k.id, name: k.company || 'A contractor' } : null,
  }
}
