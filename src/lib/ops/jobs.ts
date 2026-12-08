import { resendUnsentQuotes } from '@/lib/contractors/quote'
import { runMaintenance } from '@/lib/ops/maintenance'
import { deliverDue, type DeliveryRun } from '@/lib/outbox'
import { refreshFromShopify } from '@/lib/portal/admin/refresh'
import { confirmQuoteOrders } from '@/lib/quotes/confirmation'
import { runQuoteFollowups } from '@/lib/quotes/followups'
import { createAdminClient } from '@/lib/supabase/admin'

/**
 * The site's scheduled jobs: what each one does, how often it is meant to
 * run, and the one place they are started from.
 *
 * A job is started three ways, all through runJob():
 *   - by Vercel Cron, through its /api/cron/<name>/ route (vercel.json);
 *   - by a developer pressing Run now in the admin (Scheduled jobs);
 *   - never directly by anything else.
 *
 * Every start is recorded in `scheduled_jobs` (supabase/migrations/046): when
 * it began and ended, whether it worked, and what it reported. That record is
 * also the guard:
 *   - one run of a job at a time, always;
 *   - when the caller isn't trusted (CRON_SECRET is not set, so the route
 *     can't tell Vercel from anyone else), the job runs only in one of its
 *     scheduled slots: from the top of the hour of a time in `runsAtUtc`
 *     until SLOT_WINDOW_SECONDS after it (Vercel starts a Hobby job anywhere
 *     within its hour), once per slot,
 *     with up to MAX_TRIES_PER_SLOT tries if it fails. Any other call is
 *     answered "not due yet" and nothing happens. So an open route can't run
 *     a job early (and use up the scheduled run) or more often than its
 *     schedule.
 *   - until 046 is applied there is no shared record: a call in a slot runs the
 *     job as on main, kept to one at a time per server instance, so the
 *     scheduled jobs keep running before the migration.
 */

export type JobName = 'outbox' | 'shopify-sync' | 'maintenance' | 'contractor-quotes' | 'quote-followups'

export interface JobOutcome {
  ok: boolean
  /** Counts and short messages only: this is shown in the admin and stored. */
  result: Record<string, unknown>
}

export interface JobDef {
  name: JobName
  title: string
  /** One line for the admin: what the job does. */
  what: string
  /** Its /api/cron/ route, as written in vercel.json. */
  path: string
  /** When Vercel starts it, each day, in UTC ("HH:MM"). Must match vercel.json (a test checks). Its slots. */
  runsAtUtc: string[]
  /** How long a run may hold the job before another may start: the route's time limit and a margin. */
  lockSeconds: number
  run: () => Promise<JobOutcome>
}

const every = (hours: number, firstHour: number, minute: number) =>
  Array.from({ length: 24 / hours }, (_, i) => `${String(firstHour + i * hours).padStart(2, '0')}:${String(minute).padStart(2, '0')}`)

const HOUR = 3600

async function runOutbox(): Promise<JobOutcome> {
  const started = Date.now()
  const total: DeliveryRun = { sent: 0, retrying: 0, dead: 0 }
  try {
    while (Date.now() - started < 240_000) {
      // Five at a time: each claim's lock (five minutes) comfortably covers the deliveries in it.
      const run = await deliverDue({ limit: 5 })
      if (run.error) return { ok: false, result: { ...total, error: 'Could not claim deliveries' } }
      total.sent += run.sent
      total.retrying += run.retrying
      total.dead += run.dead
      if (run.sent + run.retrying + run.dead === 0) break
    }
    if (total.dead) console.error(`[cron/outbox] ${total.dead} delivery(ies) gave up for good; see the admin's Deliveries page`)
    return { ok: true, result: { ...total } }
  } catch (err) {
    console.error('[cron/outbox]', err)
    return { ok: false, result: { ...total, error: 'Failed' } }
  }
}

async function runShopifySync(): Promise<JobOutcome> {
  const result = await refreshFromShopify()
  if (result.error) {
    console.error('[cron/shopify-sync]', result.error)
    return { ok: false, result: { error: 'Shopify refresh failed', at: result.at } }
  }
  // Orders this run copied may have paid quotes staff sent (when the webhooks didn't arrive): their
  // buyers get the order confirmation now.
  const confirmations = await confirmQuoteOrders()
  return { ok: true, result: { orders: result.orders, customers: result.customers, hasMore: result.hasMore, at: result.at, ...(confirmations ? { confirmations } : {}) } }
}

async function runCleanup(): Promise<JobOutcome> {
  const report = await runMaintenance()
  // "skipped: …" (a migration not applied yet) is not a failure; "failed: …" is.
  const failed = Object.values(report).some((v) => typeof v === 'string' && v.startsWith('failed'))
  return { ok: !failed, result: { removed: report } }
}

async function runContractorQuotes(): Promise<JobOutcome> {
  try {
    return { ok: true, result: { tried: await resendUnsentQuotes() } }
  } catch (err) {
    console.error('[cron/contractor-quotes]', err)
    return { ok: false, result: { error: 'Failed' } }
  }
}

async function runFollowups(): Promise<JobOutcome> {
  try {
    return { ok: true, result: { ...(await runQuoteFollowups()) } }
  } catch (err) {
    console.error('[cron/quote-followups]', err)
    return { ok: false, result: { error: 'Failed' } }
  }
}

export const JOBS: Record<JobName, JobDef> = {
  outbox: {
    name: 'outbox',
    title: 'Deliveries',
    what: 'Sends whatever is waiting or didn’t go the first time: emails, new leads for Zoho (our sales system), and lead reports for our Facebook ads.',
    path: '/api/cron/outbox/',
    runsAtUtc: every(3, 0, 10),
    lockSeconds: 360,
    run: runOutbox,
  },
  'shopify-sync': {
    name: 'shopify-sync',
    title: 'Shopify catch-up',
    what: 'Copies the orders and customers that changed in Shopify (our online store) since its last run, so the numbers here stay up to date.',
    path: '/api/cron/shopify-sync/',
    runsAtUtc: every(4, 1, 40),
    lockSeconds: 360,
    run: runShopifySync,
  },
  maintenance: {
    name: 'maintenance',
    title: 'Cleanup',
    what: 'Deletes what we no longer need: expired Pro Hub sign-ins, old sign-in and password links, deliveries sent or dismissed over 30 days ago, error reports over 30 days old, and old counts we use to block too many tries.',
    path: '/api/cron/maintenance/',
    runsAtUtc: ['09:30'],
    lockSeconds: 180,
    run: runCleanup,
  },
  'contractor-quotes': {
    name: 'contractor-quotes',
    title: 'Contractor quote requests',
    what: 'Sends again any quote request from a contractor’s public page (in the last 14 days) that reached neither the contractor nor our team.',
    path: '/api/cron/contractor-quotes/',
    runsAtUtc: ['14:00'],
    lockSeconds: 180,
    run: runContractorQuotes,
  },
  'quote-followups': {
    name: 'quote-followups',
    title: 'Quote follow-ups',
    what: 'Emails website customers a reminder before their quote’s offer ends and, once it has, a new offer at today’s prices. It also closes unpaid invoices whose offer has ended. Each part runs only when its setting on the Pricing page is on.',
    path: '/api/cron/quote-followups/',
    runsAtUtc: ['15:00'],
    lockSeconds: 360,
    run: runFollowups,
  },
}

export const JOB_NAMES = Object.keys(JOBS) as JobName[]

export function isJobName(value: unknown): value is JobName {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(JOBS, value)
}

/**
 * A slot runs from the top of the scheduled hour until this long after the
 * scheduled time: on the Hobby plan Vercel starts a job anywhere within its
 * hour ("0 1 * * *" fires between 01:00 and 01:59), so a "30 9" job may come
 * at 09:05 or, read the other way, as late as 10:29.
 */
export const SLOT_WINDOW_SECONDS = 75 * 60
/** Runs an untrusted caller may start in one slot: the first, and two more if it fails. */
export const MAX_TRIES_PER_SLOT = 3
/** The least time between two tries in one slot. */
export const SLOT_RETRY_SECONDS = 10 * 60

/** The scheduled time whose slot `now` falls in (from the top of its hour to SLOT_WINDOW_SECONDS after it), or null between slots. */
export function currentSlot(job: JobDef, now = new Date()): Date | null {
  for (const t of job.runsAtUtc) {
    const [h, m] = t.split(':').map(Number)
    for (const dayOffset of [0, -1]) {
      const at = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + dayOffset, h, m)
      const opens = at - m * 60_000
      if (now.getTime() >= opens && now.getTime() <= at + SLOT_WINDOW_SECONDS * 1000) return new Date(at)
    }
  }
  return null
}

/** When Vercel next starts the job, from its daily times. */
export function nextScheduledRun(job: JobDef, now = new Date()): Date {
  const times = job.runsAtUtc.map((t) => {
    const [h, m] = t.split(':').map(Number)
    const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), h, m))
    if (at.getTime() <= now.getTime()) at.setUTCDate(at.getUTCDate() + 1)
    return at.getTime()
  })
  return new Date(Math.min(...times))
}

/** The shortest gap between two of the job's scheduled starts, in seconds. */
export function shortestScheduledGap(job: JobDef): number {
  const minutes = job.runsAtUtc.map((t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))).sort((a, b) => a - b)
  if (minutes.length === 1) return 24 * HOUR
  return Math.min(...minutes.map((m, i) => (i === 0 ? m + 1440 - minutes[minutes.length - 1] : m - minutes[i - 1]))) * 60
}

// ─── Starting a job ───

export type RunDecision = 'run' | 'busy' | 'not_due' | 'unavailable'

export interface RunReport {
  decision: RunDecision
  /** Set when the job ran. */
  outcome?: JobOutcome
  /** For "busy" and "not_due": when it may run again, if known (not shown to untrusted callers). "unavailable": the shared record couldn't be read or isn't there yet (046), so an untrusted call was not let through. */
  nextAt?: string | null
  /** False when the run record isn't in the database yet (migration 046) and the guard was kept in memory. */
  recorded: boolean
}

/** No such table or function: migration 046 hasn't been applied. */
const notThereYet = (error: { code?: string } | null | undefined) => ['PGRST202', 'PGRST205', '42883', '42P01'].includes(error?.code ?? '')

/**
 * The lock for trusted runs on one server instance, used only until the table
 * exists. Each instance keeps its own, so across many instances it is weaker
 * than the database's; the health check says so while it is in use.
 */
const local = new Map<JobName, { running: boolean; lastAttempt: number }>()

export function resetLocalJobGuard(): void {
  local.clear()
}

let warnedUnrecorded = false

/**
 * Runs a job if it may run now.
 *
 * `trusted` callers (the call carried CRON_SECRET, or a developer pressed Run
 * now) are only held back by the one-at-a-time lock, and don't use up a slot.
 * Untrusted ones run only in a scheduled slot, once per slot.
 */
export async function runJob(name: JobName, opts: { trusted: boolean; trigger: 'schedule' | 'manual'; by?: string | null }): Promise<RunReport> {
  const job = JOBS[name]
  const now = new Date()
  const slot = opts.trusted ? null : currentSlot(job, now)
  // Between slots an untrusted call does nothing, and doesn't need the database to know it.
  if (!opts.trusted && !slot) return { decision: 'not_due', nextAt: nextScheduledRun(job, now).toISOString(), recorded: false }

  const db = createAdminClient()
  const begin = await db.rpc('scheduled_job_begin', {
    p_job: name,
    p_slot: slot ? slot.toISOString() : null,
    p_max_tries: MAX_TRIES_PER_SLOT,
    p_retry_seconds: SLOT_RETRY_SECONDS,
    p_lock_seconds: job.lockSeconds,
    p_trigger: opts.trigger,
    p_run_by: opts.by ?? null,
  })

  // No shared record yet (046): the job runs as it does on main, one at a time per instance.
  if (begin.error && notThereYet(begin.error)) return runUnrecorded(job)
  if (begin.error) {
    // The record can't be reached for another reason (the database is down). A trusted caller's
    // job still runs, as it always did; an untrusted call is not let through on a guess.
    console.error(`[jobs] ${name}: the run record can’t be reached: ${begin.error.message}`)
    if (!opts.trusted) return { decision: 'unavailable', nextAt: null, recorded: false }
    return { decision: 'run', outcome: await safely(job), recorded: false }
  }

  const answer = (begin.data ?? {}) as { decision?: RunDecision; token?: string; next_at?: string | null }
  if (answer.decision !== 'run' || !answer.token) return { decision: answer.decision === 'busy' ? 'busy' : 'not_due', nextAt: answer.next_at ?? null, recorded: true }

  const outcome = await safely(job)
  const finish = await db.rpc('scheduled_job_finish', { p_job: name, p_token: answer.token, p_ok: outcome.ok, p_result: outcome.result })
  if (finish.error) console.error(`[jobs] ${name}: ran, but the result could not be recorded: ${finish.error.message}`)
  return { decision: 'run', outcome, recorded: true }
}

/** A job's own function, with anything it throws turned into a failed outcome. */
async function safely(job: JobDef): Promise<JobOutcome> {
  try {
    return await job.run()
  } catch (err) {
    console.error(`[cron/${job.name}]`, err)
    return { ok: false, result: { error: 'Failed' } }
  }
}

function warnUnrecorded() {
  if (warnedUnrecorded) return
  warnedUnrecorded = true
  console.warn('[jobs] scheduled_jobs is not in the database yet (apply 046_scheduled_jobs.sql): runs are not recorded, and are kept to one at a time per server instance only')
}

/** A run before migration 046 (as on main): one at a time per server instance, not recorded. */
async function runUnrecorded(job: JobDef): Promise<RunReport> {
  warnUnrecorded()
  const now = Date.now()
  const state = local.get(job.name) ?? { running: false, lastAttempt: 0 }
  if (state.running && now - state.lastAttempt < job.lockSeconds * 1000) return { decision: 'busy', nextAt: null, recorded: false }
  local.set(job.name, { running: true, lastAttempt: now })
  const outcome = await safely(job)
  local.set(job.name, { running: false, lastAttempt: now })
  return { decision: 'run', outcome, recorded: false }
}

// ─── For the admin and the health check ───

export interface JobStatus {
  name: JobName
  title: string
  what: string
  runsAtUtc: string[]
  nextScheduledAt: string
  lastStartedAt: string | null
  lastFinishedAt: string | null
  lastSucceededAt: string | null
  lastStatus: 'running' | 'ok' | 'failed' | null
  lastTrigger: 'schedule' | 'manual' | null
  lastRunBy: string | null
  lastResult: Record<string, unknown> | null
  /** True while a run holds the job. */
  running: boolean
}

interface JobRow {
  job: string
  last_started_at: string | null
  last_finished_at: string | null
  last_succeeded_at: string | null
  last_status: JobStatus['lastStatus']
  last_trigger: JobStatus['lastTrigger']
  last_run_by: string | null
  last_result: Record<string, unknown> | null
  locked_until: string | null
}

/** Every job with its last run. `recorded` is false until migration 046 is applied. */
export async function listJobs(now = new Date()): Promise<{ recorded: boolean; jobs: JobStatus[] }> {
  const { data, error } = await createAdminClient()
    .from('scheduled_jobs')
    .select('job, last_started_at, last_finished_at, last_succeeded_at, last_status, last_trigger, last_run_by, last_result, locked_until')
  if (error && !notThereYet(error)) throw new Error(`scheduled_jobs: ${error.message}`)
  const rows = new Map(((data ?? []) as JobRow[]).map((r) => [r.job, r]))
  return {
    recorded: !error,
    jobs: JOB_NAMES.map((name) => {
      const job = JOBS[name]
      const row = rows.get(name)
      const running = Boolean(row?.locked_until && new Date(row.locked_until).getTime() > now.getTime())
      return {
        name,
        title: job.title,
        what: job.what,
        runsAtUtc: job.runsAtUtc,
        nextScheduledAt: nextScheduledRun(job, now).toISOString(),
        lastStartedAt: row?.last_started_at ?? null,
        lastFinishedAt: row?.last_finished_at ?? null,
        lastSucceededAt: row?.last_succeeded_at ?? null,
        // A run that never reported back and whose lock has run out did not finish.
        lastStatus: row?.last_status === 'running' && !running ? 'failed' : (row?.last_status ?? null),
        lastTrigger: row?.last_trigger ?? null,
        lastRunBy: row?.last_run_by ?? null,
        lastResult: row?.last_status === 'running' && !running ? { error: 'The run did not finish (it was cut off).' } : (row?.last_result ?? null),
        running,
      }
    }),
  }
}
