import { createAdminClient } from '@/lib/supabase/admin'
import { CONTRACTOR_ROLES } from '@/lib/contractor/roles'
import { listTeam, memberName } from '@/lib/contractor/team-data'
import { RECENT_COMPLETE_DAYS } from '@/lib/contractor/jobs'
import {
  daysSince,
  earliest,
  isOpenLeadStatus,
  latest,
  lineGallons,
  OPEN_LEAD_STATUSES,
  OPEN_QUOTE_STATUSES,
  PIPELINE_STAGES,
  quoteState,
  REQUEST_OPEN_DAYS,
  STALE_QUOTE_DAYS,
  type QuoteState,
} from '@/lib/contractor/pipeline-shared'
import type { InstallStep, ProjectStage } from '@/lib/contractor/types'
import { roofSummary } from '@/lib/pricing/engine'
import { getPricingSettings } from '@/lib/pricing/settings'
import { normalizeInputs } from '@/lib/quotes/data'
import { repSeesQuote } from '@/lib/quotes/types'
import type { AdminRole } from './sections'
import { fetchAllRows, memo } from './cache'
import { dayKey } from './format'

/**
 * Staff's view of contractors' pipelines (see src/lib/contractor/pipeline-shared.ts
 * for what the pipeline is): one contractor's leads, open quotes and jobs for
 * their record page, a summary per contractor for the Contractors list, and
 * the open quotes' products and gallons for Thermo's demand table. Read-only,
 * and only from pages that require the Contractors section. Server only.
 *
 * Open leads are the contractor's projects in Lead, their website quote
 * requests they haven't opened in the portal yet (leads.contractor_id with no
 * contractor_lead_imports row), and the open leads staff referred to them
 * (leads.referred_contractor_id, migration 058). Until 058 is applied the
 * referrals are left out and `referralsReady` is false.
 */

/** Activity by the contractor's own team: not Crazy Seal staff in View as, not the website. */
const TEAM_ROLES = [...CONTRACTOR_ROLES] as string[]

const LEAD_COLS = 'id, created_at, name, email, phone, location, status, project_type, rv_length, square_footage, contractor_notified_at'

interface LeadRow {
  id: string
  created_at: string
  /** When the request from their page was emailed to them (023); null when it wasn't. */
  contractor_notified_at?: string | null
  name: string | null
  email: string | null
  phone: string | null
  location: string | null
  status: string | null
  project_type: string | null
  rv_length: string | null
  square_footage: string | null
  referred_at?: string | null
  status_changed_at?: string | null
}

/** A missing column (a migration not applied yet), as PostgREST and Postgres report it. */
function missingColumn(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  return error.code === '42703' || error.code === 'PGRST204' || /column .* does not exist|could not find the .* column/i.test(error.message ?? '')
}

let warnedReferrals = false
function noteReferralsMissing(message: string) {
  if (warnedReferrals) return
  warnedReferrals = true
  console.warn(`[contractor-pipeline] leads.referred_contractor_id isn't there yet (migration 058); referred leads are left out: ${message}`)
}

// ─── One contractor ──────────────────────────────────────────────────────

export type PipelineLeadKind = 'project' | 'request' | 'referral'

export interface AdminPipelineLead {
  id: string
  kind: PipelineLeadKind
  name: string
  /** Who and what: the customer, or the roof they asked about. */
  detail: string
  contact: string
  /** The lead's status in Leads (requests and referrals), as stored. */
  status: string | null
  value: number
  createdAt: string
  /** The last change to it: the project's update, or the referral or status change. */
  touchedAt: string
  assigneeName: string | null
  /** A request from their page: whether it was emailed to them. Null for other kinds. */
  emailed: boolean | null
}

export interface AdminPipelineQuote {
  id: string
  number: string
  roof: string
  total: number
  state: QuoteState
  expiresAt: string
  createdAt: string
  updatedAt: string
  projectName: string | null
  /** The Crazy Seal rep the quote belongs to (quotes.rep_id), for who may open it in the admin. */
  repId: string | null
  audience: 'public' | 'contractor'
  /** Made by Crazy Seal staff (the admin quote builder), not the contractor. */
  byStaff: boolean
}

export interface AdminPipelineJob {
  id: string
  name: string
  customerName: string | null
  stage: ProjectStage
  installStep: InstallStep | null
  value: number
  expectedClose: string | null
  completedOn: string | null
  createdAt: string
  updatedAt: string
  assigneeName: string | null
}

export interface ContractorPipeline {
  leads: AdminPipelineLead[]
  quotes: AdminPipelineQuote[]
  /** Projects in Quoted with no open quote. */
  quoted: AdminPipelineJob[]
  /** Won, Materials ordered, Installing; and Complete in `done` (or, without it, the last RECENT_COMPLETE_DAYS). */
  jobs: AdminPipelineJob[]
  lastActivity: { at: string; who: string; summary: string } | null
  /** Someone on their team can sign in to their portal (an active member). */
  hasPortal: boolean
  referralsReady: boolean
  recentDays: number
  /** The days whose finished jobs are listed (store days, both included), when the page picked them. */
  done: { from: string; to: string } | null
}

interface ProjectRow {
  id: string
  name: string
  stage: ProjectStage
  install_step: InstallStep | null
  value: number | string | null
  customer_id: string | null
  lead_id: string | null
  assigned_to: string | null
  expected_close: string | null
  completed_on: string | null
  created_at: string
  updated_at: string
  customer?: { name: string } | null
}

const PROJECT_COLS = 'id, name, stage, install_step, value, customer_id, lead_id, assigned_to, expected_close, completed_on, created_at, updated_at, customer:contractor_customers(name)'
const QUOTE_COLS = 'id, number, status, total, expires_at, created_at, updated_at, project_id, inputs, rep_id, audience, source, created_by_staff'

function leadAsk(l: Pick<LeadRow, 'project_type' | 'rv_length' | 'square_footage' | 'location'>): string {
  const size = l.square_footage ? `${l.square_footage} sq ft` : l.rv_length ? `${l.rv_length} RV` : null
  return [l.project_type || (l.rv_length ? 'RV roof' : null), size, l.location].filter(Boolean).join(' · ')
}

/** Still open in Leads: no status (New), or one of the open ones. Filtered in the database too, so closed leads aren't paged through. */
const OPEN_LEAD_FILTER = `status.is.null,status.in.(${OPEN_LEAD_STATUSES.join(',')})`

/**
 * Website requests for these contractors from the last REQUEST_OPEN_DAYS that no portal has imported
 * yet, still open in Leads.
 */
async function unimportedRequests(contractorIds: string[] | null, now = Date.now()): Promise<(LeadRow & { contractor_id: string })[]> {
  const db = createAdminClient()
  const since = new Date(now - REQUEST_OPEN_DAYS * 86_400_000).toISOString()
  const rows = await fetchAllRows<LeadRow & { contractor_id: string }>((from, to) => {
    let q = db.from('leads').select(`${LEAD_COLS}, contractor_id`).not('contractor_id', 'is', null).gte('created_at', since).or(OPEN_LEAD_FILTER)
    if (contractorIds) q = q.in('contractor_id', contractorIds)
    // id breaks ties, so a page boundary never repeats or skips a lead.
    return q.order('created_at', { ascending: false }).order('id').range(from, to)
  }, 20_000)
  const open = rows.filter((l) => isOpenLeadStatus(l.status))
  if (!open.length) return []
  const imported = new Set<string>()
  for (let i = 0; i < open.length; i += 150) {
    const { data, error } = await db
      .from('contractor_lead_imports')
      .select('lead_id')
      .in(
        'lead_id',
        open.slice(i, i + 150).map((l) => l.id),
      )
    if (error) throw new Error(`contractor_lead_imports: ${error.message}`)
    for (const r of (data ?? []) as { lead_id: string }[]) imported.add(r.lead_id)
  }
  return open.filter((l) => !imported.has(l.id))
}

/** Open leads staff referred to these contractors, or null when migration 058 isn't applied. */
async function referredLeads(contractorIds: string[] | null): Promise<(LeadRow & { referred_contractor_id: string })[] | null> {
  const db = createAdminClient()
  try {
    const rows = await fetchAllRows<LeadRow & { referred_contractor_id: string }>((from, to) => {
      let q = db.from('leads').select(`${LEAD_COLS}, referred_contractor_id, referred_at, status_changed_at`).not('referred_contractor_id', 'is', null).or(OPEN_LEAD_FILTER)
      if (contractorIds) q = q.in('referred_contractor_id', contractorIds)
      return q.order('created_at', { ascending: false }).order('id').range(from, to)
    }, 20_000)
    return rows.filter((l) => isOpenLeadStatus(l.status))
  } catch (err) {
    // fetchAllRows throws the error's message; a missing column means 058 isn't there yet.
    const message = err instanceof Error ? err.message : String(err)
    if (missingColumn({ message })) {
      noteReferralsMissing(message)
      return null
    }
    throw err
  }
}

/** The latest thing the contractor's own team did in their portal (contractor_activity). */
async function lastTeamActivity(contractorId: string): Promise<ContractorPipeline['lastActivity']> {
  const { data, error } = await createAdminClient()
    .from('contractor_activity')
    .select('at, actor_name, summary, actor_role, action')
    .eq('contractor_id', contractorId)
    .in('actor_role', TEAM_ROLES)
    .order('at', { ascending: false })
    .limit(1)
  if (error) throw new Error(`contractor_activity: ${error.message}`)
  const row = (data ?? [])[0] as { at: string; actor_name: string; summary: string } | undefined
  return row ? { at: row.at, who: row.actor_name, summary: row.summary } : null
}

function toJob(p: ProjectRow, names: Map<string, string>): AdminPipelineJob {
  return {
    id: p.id,
    name: p.name,
    customerName: p.customer?.name ?? null,
    stage: p.stage,
    installStep: p.install_step,
    value: Number(p.value) || 0,
    expectedClose: p.expected_close,
    completedOn: p.completed_on,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
    assigneeName: p.assigned_to ? (names.get(p.assigned_to) ?? null) : null,
  }
}

/**
 * One contractor's pipeline, as their owner would see it, for their admin record page. Complete jobs
 * are the ones finished in `done` (the record page's date bar, store days), or without it in the last
 * RECENT_COMPLETE_DAYS.
 */
export async function getContractorPipeline(contractorId: string, now = Date.now(), done?: { from: string; to: string }): Promise<ContractorPipeline> {
  const db = createAdminClient()
  const [projectsRes, quotesRes, requests, referrals, team, lastActivity] = await Promise.all([
    db.from('contractor_projects').select(PROJECT_COLS).eq('contractor_id', contractorId).in('stage', [...PIPELINE_STAGES]).order('updated_at', { ascending: false }).limit(2000),
    db.from('quotes').select(QUOTE_COLS).eq('contractor_id', contractorId).in('status', [...OPEN_QUOTE_STATUSES]).order('created_at', { ascending: false }).limit(500),
    unimportedRequests([contractorId], now),
    referredLeads([contractorId]),
    listTeam(contractorId),
    lastTeamActivity(contractorId),
  ])
  if (projectsRes.error) throw new Error(`contractor_projects: ${projectsRes.error.message}`)
  if (quotesRes.error) throw new Error(`quotes: ${quotesRes.error.message}`)
  const names = new Map(team.map((m) => [m.pro_user_id, memberName(m)]))
  const doneSince = now - RECENT_COMPLETE_DAYS * 86_400_000
  // The day a job finished: its completion date, or else the store day it last changed.
  const doneDay = (p: ProjectRow) => p.completed_on ?? dayKey(p.updated_at)
  const projects = ((projectsRes.data ?? []) as unknown as ProjectRow[]).filter((p) =>
    p.stage !== 'complete'
      ? true
      : done
        ? doneDay(p) >= done.from && doneDay(p) <= done.to
        : Date.parse(p.completed_on ? `${p.completed_on}T12:00:00Z` : p.updated_at) >= doneSince,
  )
  const projectName = new Map(projects.map((p) => [p.id, p.name]))

  type QuoteRowLite = {
    id: string
    number: string
    status: string
    total: number | string
    expires_at: string
    created_at: string
    updated_at: string
    project_id: string | null
    inputs: unknown
    rep_id: string | null
    audience: 'public' | 'contractor'
    source: string | null
    created_by_staff: string | null
  }
  const quotes: AdminPipelineQuote[] = []
  for (const q of (quotesRes.data ?? []) as QuoteRowLite[]) {
    const state = quoteState(q, now)
    if (!state) continue
    quotes.push({
      id: q.id,
      number: q.number,
      roof: roofSummary(normalizeInputs(q.inputs)),
      total: Number(q.total) || 0,
      state,
      expiresAt: q.expires_at,
      createdAt: q.created_at,
      updatedAt: q.updated_at,
      projectName: q.project_id ? (projectName.get(q.project_id) ?? null) : null,
      repId: q.rep_id,
      audience: q.audience,
      byStaff: q.source === 'admin' || Boolean(q.created_by_staff),
    })
  }
  // Soonest to run out first; expired ones last.
  quotes.sort((a, b) => Number(a.state === 'expired') - Number(b.state === 'expired') || Date.parse(a.expiresAt) - Date.parse(b.expiresAt))
  const quotedWithQuote = new Set((quotesRes.data ?? []).map((q) => (q as QuoteRowLite).project_id).filter(Boolean))

  const leads: AdminPipelineLead[] = [
    ...projects
      .filter((p) => p.stage === 'lead')
      .map((p) => ({
        id: p.id,
        kind: 'project' as const,
        name: p.name,
        detail: p.customer?.name ?? '',
        contact: '',
        status: null,
        value: Number(p.value) || 0,
        createdAt: p.created_at,
        touchedAt: p.updated_at,
        assigneeName: p.assigned_to ? (names.get(p.assigned_to) ?? null) : null,
        emailed: null,
      })),
    ...requests.map((l) => ({
      id: l.id,
      kind: 'request' as const,
      name: l.name || 'No name given',
      detail: leadAsk(l),
      contact: [l.phone, l.email].filter(Boolean).join(' · '),
      status: l.status,
      value: 0,
      createdAt: l.created_at,
      touchedAt: l.created_at,
      assigneeName: null,
      emailed: Boolean(l.contractor_notified_at),
    })),
    ...(referrals ?? []).map((l) => ({
      id: l.id,
      kind: 'referral' as const,
      name: l.name || 'No name given',
      detail: leadAsk(l),
      contact: [l.phone, l.email].filter(Boolean).join(' · '),
      status: l.status,
      value: 0,
      // When it became theirs: the day we referred it.
      createdAt: l.referred_at ?? l.created_at,
      touchedAt: latest(l.referred_at, l.status_changed_at, l.created_at) ?? l.created_at,
      assigneeName: null,
      emailed: null,
    })),
  ]
  // A lead shows once: a referral that is also a request from their page shows as the request, and one
  // they already opened in their portal shows as its project.
  const seen = new Set<string>(projects.map((p) => p.lead_id).filter((id): id is string => Boolean(id)))
  const uniqueLeads = leads.filter((l) => (l.kind === 'project' ? true : seen.has(l.id) ? false : (seen.add(l.id), true)))
  uniqueLeads.sort((a, b) => Date.parse(a.touchedAt) - Date.parse(b.touchedAt))

  return {
    leads: uniqueLeads,
    quotes,
    quoted: projects.filter((p) => p.stage === 'quoted' && !quotedWithQuote.has(p.id)).map((p) => toJob(p, names)),
    jobs: projects.filter((p) => ['won', 'ordered', 'in_progress', 'complete'].includes(p.stage)).map((p) => toJob(p, names)),
    lastActivity,
    hasPortal: team.some((m) => m.status === 'active'),
    referralsReady: referrals !== null,
    recentDays: RECENT_COMPLETE_DAYS,
    done: done ? { from: done.from, to: done.to } : null,
  }
}

/**
 * Whether this staff login can open a contractor's quote on the admin's quote page: it needs the
 * Quotes section, and a Sales rep only opens their own quotes (and the website's unclaimed ones),
 * as the Quotes page allows (repSeesQuote). Otherwise the panel offers it through View as.
 */
export function adminOpensQuote(
  admin: { role: AdminRole; canQuotes: boolean; repId: string | null },
  q: Pick<AdminPipelineQuote, 'repId' | 'audience'>,
): boolean {
  if (!admin.canQuotes) return false
  return admin.role !== 'sales_rep' || repSeesQuote({ rep_id: q.repId, audience: q.audience }, admin.repId)
}

// ─── Every contractor (the Contractors list) ─────────────────────────────

export interface PipelineSummary {
  /** Projects in Lead, website requests not opened yet, and open referrals. */
  openLeads: number
  /** Of openLeads, the ones staff referred. */
  referredLeads: number
  openQuotes: number
  openQuoteValue: number
  /** Projects in Quoted with no open quote (count toward going quiet, not toward the quote columns). */
  quotedProjects: number
  /** The latest thing their team did in the portal, or their latest order, whichever is later. */
  lastActivityAt: string | null
  /** When their oldest open lead or quote arrived. */
  oldestOpenAt: string | null
}

export function emptySummary(): PipelineSummary {
  return { openLeads: 0, referredLeads: 0, openQuotes: 0, openQuoteValue: 0, quotedProjects: 0, lastActivityAt: null, oldestOpenAt: null }
}

/** How many open leads and quotes a summary has (what "going quiet" needs something of). */
export function openCount(s: PipelineSummary): number {
  return s.openLeads + s.openQuotes + s.quotedProjects
}

/** The latest thing each contractor's own team did in their portal, one indexed lookup per contractor, a few at a time. */
async function latestTeamActivity(contractorIds: string[]): Promise<Map<string, string>> {
  const db = createAdminClient()
  const out = new Map<string, string>()
  const BATCH = 12
  for (let i = 0; i < contractorIds.length; i += BATCH) {
    const batch = contractorIds.slice(i, i + BATCH)
    const results = await Promise.all(
      batch.map((id) => db.from('contractor_activity').select('at').eq('contractor_id', id).in('actor_role', TEAM_ROLES).order('at', { ascending: false }).limit(1)),
    )
    results.forEach((r, j) => {
      if (r.error) throw new Error(`contractor_activity: ${r.error.message}`)
      const at = (r.data?.[0] as { at: string } | undefined)?.at
      if (at) out.set(batch[j], at)
    })
  }
  return out
}

/**
 * Every contractor's pipeline in numbers, keyed by contractor id (contractors
 * with nothing open and no activity are left out). Cached for a minute, like
 * the rest of the list's data. The list page adds each contractor's latest
 * order (from the Shopify copy) as activity too.
 */
export function getPipelineSummaries(): Promise<{ byContractor: Map<string, PipelineSummary>; referralsReady: boolean }> {
  return memo('contractor-pipeline-summaries', 60_000, async () => {
    const db = createAdminClient()
    const [projects, quotes, requests, referrals, members, imported] = await Promise.all([
      fetchAllRows<{ id: string; contractor_id: string; stage: ProjectStage; created_at: string }>(
        (from, to) => db.from('contractor_projects').select('id, contractor_id, stage, created_at').in('stage', ['lead', 'quoted']).order('id').range(from, to),
        50_000,
      ),
      fetchAllRows<{ id: string; contractor_id: string; status: string; total: number | string; expires_at: string; created_at: string; project_id: string | null }>(
        (from, to) =>
          db
            .from('quotes')
            .select('id, contractor_id, status, total, expires_at, created_at, project_id')
            .not('contractor_id', 'is', null)
            .in('status', [...OPEN_QUOTE_STATUSES])
            .order('id')
            .range(from, to),
        50_000,
      ),
      unimportedRequests(null),
      referredLeads(null),
      // Who could have team activity at all (anyone on a team, in any status), and which leads are already projects.
      fetchAllRows<{ contractor_id: string }>((from, to) => db.from('contractor_members').select('contractor_id').order('contractor_id').order('pro_user_id').range(from, to), 50_000),
      fetchAllRows<{ contractor_id: string; lead_id: string }>(
        (from, to) => db.from('contractor_projects').select('contractor_id, lead_id').not('lead_id', 'is', null).order('id').range(from, to),
        50_000,
      ),
    ])

    const out = new Map<string, PipelineSummary>()
    const of = (id: string) => {
      let s = out.get(id)
      if (!s) out.set(id, (s = emptySummary()))
      return s
    }
    const quotedWithQuote = new Set(quotes.map((q) => q.project_id).filter(Boolean))
    for (const p of projects) {
      const s = of(p.contractor_id)
      if (p.stage === 'lead') s.openLeads += 1
      else if (!quotedWithQuote.has(p.id)) s.quotedProjects += 1
      else continue
      s.oldestOpenAt = earliest(s.oldestOpenAt, p.created_at)
    }
    for (const q of quotes) {
      const s = of(q.contractor_id)
      s.openQuotes += 1
      s.openQuoteValue += Number(q.total) || 0
      s.oldestOpenAt = earliest(s.oldestOpenAt, q.created_at)
    }
    // Each lead counts once per contractor: a request from A's page that staff referred to B counts for both,
    // and a referral A already has as a project counts as the project.
    const counted = new Set<string>(imported.map((p) => `${p.contractor_id}:${p.lead_id}`))
    for (const l of requests) {
      counted.add(`${l.contractor_id}:${l.id}`)
      const s = of(l.contractor_id)
      s.openLeads += 1
      s.oldestOpenAt = earliest(s.oldestOpenAt, l.created_at)
    }
    for (const l of referrals ?? []) {
      if (counted.has(`${l.referred_contractor_id}:${l.id}`)) continue
      const s = of(l.referred_contractor_id)
      s.openLeads += 1
      s.referredLeads += 1
      s.oldestOpenAt = earliest(s.oldestOpenAt, l.referred_at ?? l.created_at)
    }
    // Only contractors with a team can have their team's activity; one indexed lookup each.
    const activity = await latestTeamActivity([...new Set(members.map((m) => m.contractor_id))])
    for (const [id, at] of activity) of(id).lastActivityAt = at
    return { byContractor: out, referralsReady: referrals !== null }
  })
}

// ─── Demand for Thermo ───────────────────────────────────────────────────

/** When an open quote is likely to turn into an order. */
export type CloseBucket = 'won' | 'week' | 'month' | 'later' | 'unknown'

export const CLOSE_BUCKET_LABEL: Record<CloseBucket, string> = {
  won: 'Job won, not ordered',
  week: 'Within 7 days',
  month: 'Within 30 days',
  later: 'Later',
  unknown: 'No date to go on',
}

export interface DemandLine {
  quoteId: string
  quoteNumber: string
  contractorId: string
  contractorName: string
  state: QuoteState
  projectStage: ProjectStage | null
  /** The expected close: the project's date, else the end of the held price (null once that's passed). */
  expectedClose: string | null
  bucket: CloseBucket
  product: string
  variant: string
  quantity: number
  gallons: number | null
  lineTotal: number
}

export interface DemandRow {
  key: string
  product: string
  variant: string
  quotes: number
  quantity: number
  gallons: number | null
  value: number
  /** Gallons (or units, for products not sold by the gallon) by when they're likely to be ordered. */
  byBucket: Record<CloseBucket, number>
  earliestClose: string | null
}

/**
 * When a quote is likely to close: a won job any day now; else the project's
 * expected close date (if it hasn't passed); else the end of its held price
 * (if it hasn't run out); else nothing to go on.
 */
export function closeBucket(p: { projectStage: ProjectStage | null; projectClose: string | null; expiresAt: string; state: QuoteState }, now: number): { bucket: CloseBucket; at: string | null } {
  if (p.projectStage === 'won') return { bucket: 'won', at: p.projectClose }
  // A job's expected close that has already passed says nothing; the held price's end still does.
  let at: string | null = p.projectClose ? `${p.projectClose}T12:00:00Z` : null
  if (at && Date.parse(at) < now) at = null
  if (!at && p.state !== 'expired') at = p.expiresAt
  if (!at) return { bucket: 'unknown', at: null }
  const days = (Date.parse(at) - now) / 86_400_000
  return { bucket: days <= 7 ? 'week' : days <= 30 ? 'month' : 'later', at }
}

/** The price list's tote size in gallons (pricing_settings.price_list.tote.gallons), or 275 if it can't be read. */
async function toteGallons(): Promise<number> {
  try {
    const n = Number((await getPricingSettings()).price_list?.tote?.gallons)
    return Number.isFinite(n) && n > 0 ? n : 275
  } catch (err) {
    console.error('[contractor-pipeline] pricing settings for the tote size', err)
    return 275
  }
}

/**
 * Every open contractor quote's lines, with what they are and when they're likely to be ordered.
 * Quotes whose held price ran out more than STALE_QUOTE_DAYS ago are left out unless the job is won:
 * nothing closes an expired quote, so they'd only pile up.
 */
export async function getDemandLines(now = Date.now()): Promise<DemandLine[]> {
  const db = createAdminClient()
  const tote = await toteGallons()
  const quotes = await fetchAllRows<{ id: string; number: string; contractor_id: string; status: string; expires_at: string; project_id: string | null; lines: unknown }>(
    (from, to) =>
      db
        .from('quotes')
        .select('id, number, contractor_id, status, expires_at, project_id, lines')
        .not('contractor_id', 'is', null)
        .in('status', [...OPEN_QUOTE_STATUSES])
        .order('id')
        .range(from, to),
    20_000,
  )
  if (!quotes.length) return []
  const projectIds = [...new Set(quotes.map((q) => q.project_id).filter((id): id is string => Boolean(id)))]
  const contractorIds = [...new Set(quotes.map((q) => q.contractor_id))]
  const projects = new Map<string, { stage: ProjectStage; expected_close: string | null }>()
  for (let i = 0; i < projectIds.length; i += 150) {
    const { data, error } = await db.from('contractor_projects').select('id, stage, expected_close').in('id', projectIds.slice(i, i + 150))
    if (error) throw new Error(`contractor_projects: ${error.message}`)
    for (const p of (data ?? []) as { id: string; stage: ProjectStage; expected_close: string | null }[]) projects.set(p.id, p)
  }
  const names = new Map<string, string>()
  for (let i = 0; i < contractorIds.length; i += 150) {
    const { data, error } = await db.from('contractors').select('id, company, first_name, last_name').in('id', contractorIds.slice(i, i + 150))
    if (error) throw new Error(`contractors: ${error.message}`)
    for (const c of (data ?? []) as { id: string; company: string | null; first_name: string | null; last_name: string | null }[]) {
      names.set(c.id, c.company?.trim() || [c.first_name, c.last_name].filter(Boolean).join(' ') || 'Contractor')
    }
  }
  const out: DemandLine[] = []
  for (const q of quotes) {
    const state = quoteState(q, now)
    if (!state) continue
    const project = q.project_id ? projects.get(q.project_id) : undefined
    if (state === 'expired' && project?.stage !== 'won' && (daysSince(q.expires_at, now) ?? 0) > STALE_QUOTE_DAYS) continue
    const { bucket, at } = closeBucket({ projectStage: project?.stage ?? null, projectClose: project?.expected_close ?? null, expiresAt: q.expires_at, state }, now)
    for (const raw of Array.isArray(q.lines) ? q.lines : []) {
      const l = raw as { product_handle?: string; product_title?: string; variant_title?: string; quantity?: number | string; line_total?: number | string }
      const quantity = Number(l.quantity) || 0
      if (quantity <= 0) continue
      const per = lineGallons(l, tote)
      out.push({
        quoteId: q.id,
        quoteNumber: q.number,
        contractorId: q.contractor_id,
        contractorName: names.get(q.contractor_id) ?? 'Contractor',
        state,
        projectStage: project?.stage ?? null,
        expectedClose: at,
        bucket,
        product: l.product_title?.trim() || l.product_handle || 'Product',
        variant: l.variant_title?.trim() || '',
        quantity,
        gallons: per === null ? null : Math.round(per * quantity * 100) / 100,
        lineTotal: Number(l.line_total) || 0,
      })
    }
  }
  return out
}

/** The lines added up by product and size, biggest gallons first. */
export function demandRows(lines: DemandLine[]): DemandRow[] {
  const rows = new Map<string, DemandRow & { quoteIds: Set<string> }>()
  for (const l of lines) {
    const key = `${l.product}\u0000${l.variant}`
    let r = rows.get(key)
    if (!r) {
      r = {
        key,
        product: l.product,
        variant: l.variant,
        quotes: 0,
        quantity: 0,
        gallons: l.gallons === null ? null : 0,
        value: 0,
        byBucket: { won: 0, week: 0, month: 0, later: 0, unknown: 0 },
        earliestClose: null,
        quoteIds: new Set(),
      }
      rows.set(key, r)
    }
    r.quoteIds.add(l.quoteId)
    r.quantity += l.quantity
    if (r.gallons !== null && l.gallons !== null) r.gallons += l.gallons
    r.value += l.lineTotal
    r.byBucket[l.bucket] += l.gallons ?? l.quantity
    if (l.expectedClose) r.earliestClose = earliest(r.earliestClose, l.expectedClose)
  }
  return [...rows.values()]
    .map(({ quoteIds, ...r }) => ({ ...r, quotes: quoteIds.size, gallons: r.gallons === null ? null : Math.round(r.gallons * 100) / 100 }))
    .sort((a, b) => (b.gallons ?? -1) - (a.gallons ?? -1) || b.quantity - a.quantity || a.product.localeCompare(b.product))
}

