// A contractor's pipeline: their leads, their Crazy Seal quotes and their jobs,
// in one picture. The portal's Leads & quotes page and the admin's contractor
// record both show it (src/lib/contractor/pipeline.ts and
// src/lib/portal/admin/contractor-pipeline.ts read it).
//
// There is one pipeline, not a new table. A contractor's project
// (contractor_projects, 032) is the backbone: Lead, Quoted, Won, Materials
// ordered, Installing, Complete (or Lost). Their Crazy Seal materials quotes
// (quotes, 033) hang off it by project_id, and saving one moves a Lead to
// Quoted; paying for one moves the job to Materials ordered. The portal's
// first tables (contractor_opportunities, contractor_quotes, contractor_jobs in
// 027) were never used and stay empty. Website quote requests from the
// contractor's page (leads.contractor_id) become Lead projects the next time
// the contractor opens their portal; leads staff hand to a contractor
// (leads.referred_contractor_id, 058) stay Crazy Seal's leads.
//
// Plain module: safe to import from client components.

import { isExpired, type QuoteStatus } from '@/lib/quotes/types'
import type { InstallStep, ProjectStage } from './types'

/** The project stages the pipeline shows: the open ones, and Complete for a while after. Lost stays on the board. */
export const PIPELINE_STAGES: readonly ProjectStage[] = ['lead', 'quoted', 'won', 'ordered', 'in_progress', 'complete']

/** The job stages, in the order the page lists them. */
export const JOB_GROUPS: readonly ProjectStage[] = ['won', 'ordered', 'in_progress', 'complete']

/** Jobs still underway (not yet complete). */
export const OPEN_JOB_STAGES: readonly ProjectStage[] = ['won', 'ordered', 'in_progress']

/** One open Crazy Seal quote, as the pipeline shows it (no costs, no buyer details). */
export interface PipelineQuote {
  id: string
  number: string
  /** "32 ft RV (256 sq ft), over existing roof, White". */
  roof: string
  /** What the contractor pays Crazy Seal for the materials. */
  total: number
  state: QuoteState
  /** The status pill the quote lists use ("Open", "At checkout", "Price expired"). */
  pill: string
  pillLabel: string
  expiresAt: string
  /** What's still needed before it can be ordered ("Phone number"). */
  missing: string[]
  project: { id: string; name: string } | null
  createdAt: string
  updatedAt: string
  /** Made by the viewer (the Mine filter). */
  mine: boolean
}

/** One project (a roof job) as the pipeline shows it. */
export interface PipelineProject {
  id: string
  name: string
  stage: ProjectStage
  installStep: InstallStep | null
  customerName: string | null
  /** The job's price to the customer, as typed on the project. */
  value: number
  roofType: string | null
  sqft: number | null
  place: string
  assigneeName: string | null
  /** A quote request from the contractor's Crazy Seal page. */
  fromWebsite: boolean
  expectedClose: string | null
  completedOn: string | null
  createdAt: string
  updatedAt: string
  /** The customer's phone and email, when the viewer may open that customer. */
  phone: string | null
  email: string | null
  /** Open Crazy Seal quotes on this project the viewer can see, soonest to run out first. */
  quoteIds: string[]
  /** Open quotes on this project a teammate made that the viewer's role can't open (so it isn't priced twice). */
  teammateQuotes: number
  /** Assigned to the viewer or made by them (the Mine filter, as on the Projects board). */
  mine: boolean
}

/** What the portal's Leads & quotes page gets (safe to send to the browser). */
export interface PipelineData {
  /** When the page was read (ms), so the server and the browser count days the same way. */
  now: number
  /** Projects in PIPELINE_STAGES the viewer can see (Complete only for `recentDays`). */
  projects: PipelineProject[]
  /** Every open quote the viewer can see; null when their role sees no quotes. */
  quotes: PipelineQuote[] | null
  recentDays: number
  can: {
    createQuote: boolean
    order: boolean
    editProjects: boolean
    customers: boolean
  }
}

/** "Austin, TX", or the ZIP when that's all there is. */
export function placeOf(site: { city?: string | null; state?: string | null; zip?: string | null } | null | undefined): string {
  if (!site) return ''
  const city = [site.city, site.state].filter(Boolean).join(', ')
  return city || site.zip || ''
}

export interface Tally {
  count: number
  value: number
}

function tally<T>(list: T[], value: (x: T) => number): Tally {
  return { count: list.length, value: list.reduce((s, x) => s + (value(x) || 0), 0) }
}

/**
 * The page's groups: Leads (projects in Lead), Quotes (every open quote by
 * where it stands, then projects in Quoted with no open quote shown), and
 * Jobs (Won, Materials ordered, Installing, Complete). With `mineOnly`, only
 * the viewer's own. Each project shows once; a quote shows once, under
 * Quotes, and a lead or job with an open quote links to it.
 */
export function arrangePipeline(data: Pick<PipelineData, 'projects' | 'quotes'>, mineOnly: boolean) {
  const projects = mineOnly ? data.projects.filter((p) => p.mine) : data.projects
  const quotes = data.quotes ? (mineOnly ? data.quotes.filter((q) => q.mine) : data.quotes) : null
  const shownQuotes = new Set((quotes ?? []).map((q) => q.id))
  const leads = projects.filter((p) => p.stage === 'lead')
  const quoted = projects.filter((p) => p.stage === 'quoted' && !p.quoteIds.some((id) => shownQuotes.has(id)))
  const jobs = projects.filter((p) => JOB_GROUPS.includes(p.stage))
  const openJobs = jobs.filter((p) => OPEN_JOB_STAGES.includes(p.stage))
  return {
    leads,
    quotes,
    quoteGroups: QUOTE_STATES.map((state) => {
      const items = (quotes ?? []).filter((q) => q.state === state)
      return { state, items, ...tally(items, (q) => q.total) }
    }),
    quoted: { items: quoted, ...tally(quoted, (p) => p.value) },
    jobGroups: JOB_GROUPS.map((stage) => {
      const items = jobs.filter((p) => p.stage === stage)
      return { stage, items, ...tally(items, (p) => p.value) }
    }),
    totals: {
      leads: tally(leads, (p) => p.value),
      quotes: tally(quotes ?? [], (q) => q.total),
      jobs: tally(openJobs, (p) => p.value),
      installing: jobs.filter((p) => p.stage === 'in_progress').length,
      done: jobs.filter((p) => p.stage === 'complete').length,
    },
  }
}

/** "No activity in N days": a contractor with open leads or quotes and no activity for this long has gone quiet. */
export const QUIET_DAYS = 14
/** A lead goes cold fast: one with no change for this many days says how long it has waited. */
export const LEAD_WAIT_DAYS = 3
/**
 * A quote request from the contractor's page that they never opened in their portal counts as an
 * open lead for this many days. After that it stays under Leads for staff, but stops counting here,
 * so a contractor who never signs in isn't marked quiet for ever by one old request.
 */
export const REQUEST_OPEN_DAYS = 60
/** Demand for Thermo leaves out quotes whose held price ran out more than this many days ago (unless the job is won). */
export const STALE_QUOTE_DAYS = 30

/**
 * A Crazy Seal lead (the leads table) that is still being worked. 058 adds
 * Quoted, Won and Lost to New, Contacted, Qualified, Closed and Spam; a lead
 * with no status is New.
 */
export const OPEN_LEAD_STATUSES = ['new', 'contacted', 'qualified', 'quoted'] as const

export function isOpenLeadStatus(status: string | null | undefined): boolean {
  return !status || (OPEN_LEAD_STATUSES as readonly string[]).includes(status)
}

/** Quote statuses the buyer can still act on. */
export const OPEN_QUOTE_STATUSES: readonly QuoteStatus[] = ['open', 'checkout']

/**
 * Where an open quote stands for the contractor: the price is held and it can
 * be ordered, someone opened checkout and hasn't paid, or the held price ran
 * out and needs refreshing. Null for a quote that isn't open.
 */
export type QuoteState = 'ready' | 'checkout' | 'expired'

export const QUOTE_STATES: readonly QuoteState[] = ['ready', 'checkout', 'expired']

export const QUOTE_STATE_LABEL: Record<QuoteState, string> = {
  ready: 'Ready to order',
  checkout: 'At checkout',
  expired: 'Price expired',
}

export function quoteState(q: { status: string; expires_at: string }, now: number): QuoteState | null {
  if (q.status !== 'open' && q.status !== 'checkout') return null
  if (isExpired(q, now)) return 'expired'
  return q.status === 'checkout' ? 'checkout' : 'ready'
}

/** A quote whose held price ends within this many hours shows "Ends in …". */
export const ENDING_SOON_HOURS = 24

const DAY = 86_400_000

/** Whole days from `iso` to `now` (0 on the same day), or null without a date. */
export function daysSince(iso: string | null | undefined, now: number): number | null {
  if (!iso) return null
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return null
  return Math.max(0, Math.floor((now - t) / DAY))
}

/** The latest of these times (ISO strings), or null when none is given. */
export function latest(...isos: Array<string | null | undefined>): string | null {
  let best: string | null = null
  let bestT = -Infinity
  for (const iso of isos) {
    if (!iso) continue
    const t = Date.parse(iso)
    if (!Number.isNaN(t) && t > bestT) {
      best = iso
      bestT = t
    }
  }
  return best
}

/** The earliest of these times, or null. */
export function earliest(...isos: Array<string | null | undefined>): string | null {
  let best: string | null = null
  let bestT = Infinity
  for (const iso of isos) {
    if (!iso) continue
    const t = Date.parse(iso)
    if (!Number.isNaN(t) && t < bestT) {
      best = iso
      bestT = t
    }
  }
  return best
}

/**
 * How many days a contractor has gone quiet: since their last activity, or
 * since their oldest open lead or quote arrived if that's later (a lead that
 * came in yesterday hasn't been ignored for a month). Null when they have
 * nothing open, so there's nothing to be quiet about.
 */
export function idleDays(p: { open: number; lastActivityAt: string | null; oldestOpenAt: string | null }, now: number): number | null {
  if (p.open <= 0) return null
  return daysSince(latest(p.lastActivityAt, p.oldestOpenAt), now)
}

/** Has open leads or quotes, and nothing done for `days` days or more. */
export function isQuiet(p: { open: number; lastActivityAt: string | null; oldestOpenAt: string | null }, days: number, now: number): boolean {
  const idle = idleDays(p, now)
  return idle !== null && idle >= days
}

/** "today", "1 day", "12 days". */
export function dayCount(n: number): string {
  return n <= 0 ? 'today' : `${n} day${n === 1 ? '' : 's'}`
}

/** How long a held price has left, in words: "5h left", "2 days left", or "Ended". */
export function timeLeft(expiresAt: string, now: number): string {
  const ms = Date.parse(expiresAt) - now
  if (Number.isNaN(ms) || ms <= 0) return 'Ended'
  const hours = Math.floor(ms / 3_600_000)
  if (hours < 1) return `${Math.max(1, Math.floor(ms / 60_000))}m left`
  if (hours < 48) return `${hours}h left`
  return `${Math.floor(hours / 24)} days left`
}

/** Gallons in one unit of a quote line, from its size ("5 Gallon", "White / 1 gal", a 275-gallon tote); null when it isn't sold by the gallon (caulk, tape). */
export function lineGallons(line: { product_handle?: string | null; product_title?: string | null; variant_title?: string | null }, toteGallons = 275): number | null {
  const text = `${line.variant_title ?? ''} ${line.product_title ?? ''}`
  const m = text.match(/(\d+(?:\.\d+)?)\s*(?:gal\b|gals\b|gallons?\b)/i)
  if (m) {
    const n = Number(m[1])
    if (Number.isFinite(n) && n > 0) return n
  }
  if (/\btote\b/i.test(`${line.product_handle ?? ''} ${text}`)) return toteGallons
  return null
}
