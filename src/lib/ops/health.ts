import { verifyGmail } from '@/lib/email/gmail'
import { recentErrors } from '@/lib/ops/errors'
import { JOBS, listJobs, shortestScheduledGap } from '@/lib/ops/jobs'
import { outboxHealth } from '@/lib/outbox'
import { getShopifyAdminToken } from '@/lib/shopify/admin'
import { createAdminClient } from '@/lib/supabase/admin'
import { cronMode } from '@/lib/security/cron-auth'
import { verifyZohoAccess } from '@/lib/zoho/client'

/**
 * The site's health check: is each thing the site depends on working, and is
 * anything quietly piling up?
 *
 *   fail  the site can't do part of its job right now (the database is down,
 *         a required setting is missing, Gmail refuses the login). The check
 *         answers 503 so an uptime monitor alerts.
 *   warn  it works, but someone should look: failed deliveries, a stale
 *         Shopify copy, leads that never reached Zoho, errors in the last
 *         hour, a migration that isn't applied. The check still answers 200, with status "degraded".
 *
 * The always-on checks read only this site's own database and settings, so
 * the check is cheap enough to poll every minute. `deep` also signs in to
 * Gmail, Zoho and Shopify (no email is sent, nothing is written); poll that
 * less often.
 *
 * It never returns a secret or a customer's details: counts, ages and
 * setting names only.
 */

export type HealthLevel = 'ok' | 'warn' | 'fail'

export interface HealthCheck {
  name: string
  level: HealthLevel
  detail: string
}

export interface HealthReport {
  ok: boolean
  status: 'ok' | 'degraded' | 'down'
  at: string
  checks: HealthCheck[]
}

const minutesSince = (iso: string | null | undefined) => (iso ? Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000)) : null)

function age(minutes: number): string {
  if (minutes < 90) return `${minutes} min`
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h`
  return `${Math.round(minutes / 1440)} days`
}

const message = (err: unknown) => (err instanceof Error ? err.message : typeof err === 'object' && err && 'message' in err ? String((err as { message: unknown }).message) : String(err)).slice(0, 200)

/** Settings the site can't do its job without, by what stops working. Names only. */
const REQUIRED_SETTINGS: [string[], string][] = [
  [['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SECRET_KEY'], 'the database'],
  [['TURNSTILE_SECRET_KEY'], 'every public form (they refuse without the human check)'],
  [['GMAIL_CLIENT_ID', 'GMAIL_CLIENT_SECRET', 'GMAIL_REFRESH_TOKEN'], 'all outgoing email'],
  [['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'], 'photo uploads'],
]
const RECOMMENDED_SETTINGS: [string[], string][] = [
  [['PDF_SECRET'], 'warranty certificate links are signed with the database key instead of their own secret'],
  [['ORDER_PAGE_SECRET'], 'customer order page links are signed with PDF_SECRET (or the database key) instead of their own secret'],
  [['NEXT_PUBLIC_SITE_URL'], 'emailed links fall back to https://crazyseal.com'],
  [['ZOHO_CLIENT_ID', 'ZOHO_CLIENT_SECRET', 'ZOHO_REFRESH_TOKEN'], 'leads are not sent to Zoho CRM'],
  [['SHOPIFY_STORE_DOMAIN', 'SHOPIFY_CLIENT_ID', 'SHOPIFY_CLIENT_SECRET'], 'the store, orders and quotes can’t reach Shopify'],
  [['PORTAL_SESSION_SECRET'], 'the backup admin login is off'],
]

const isSet = (name: string) => Boolean(process.env[name]?.trim())

function settingsCheck(): HealthCheck {
  const broken = REQUIRED_SETTINGS.filter(([names]) => !names.every(isSet)).map(([names, what]) => `${names.filter((n) => !isSet(n)).join(', ')} (${what})`)
  if (broken.length) return { name: 'settings', level: 'fail', detail: `Missing: ${broken.join('; ')}` }
  const weak = RECOMMENDED_SETTINGS.filter(([names]) => !names.every(isSet)).map(([names, what]) => `${names.filter((n) => !isSet(n)).join(', ')}: ${what}`)
  if (weak.length) return { name: 'settings', level: 'warn', detail: `Not set: ${weak.join('; ')}` }
  return { name: 'settings', level: 'ok', detail: 'Every required setting is present.' }
}

/**
 * The scheduled jobs: whether they answer to Vercel only (CRON_SECRET), and
 * whether each one has been working. A job that failed its last run, or hasn't
 * succeeded in more than twice the gap between its scheduled starts (plus the
 * hour Vercel may start it late), is named. A job with no run on record yet
 * isn't: right after a deploy that is normal.
 */
async function jobsCheck(now = new Date()): Promise<HealthCheck> {
  const notes: string[] = []
  const open = cronMode() === 'open'
  if (open) notes.push('CRON_SECRET not set: jobs running in open mode (each only in its scheduled slots; set CRON_SECRET in Vercel to require it)')
  try {
    const { recorded, jobs } = await listJobs(now)
    if (!recorded) notes.push(open ? 'runs are not recorded, and each job is kept to one run at a time per server instance only (apply 046_scheduled_jobs.sql)' : 'runs are not recorded (is 046_scheduled_jobs.sql applied?)')
    for (const job of jobs) {
      if (job.running) continue
      const allowedMs = (2 * shortestScheduledGap(JOBS[job.name]) + 3600) * 1000
      if (job.lastStatus === 'failed') notes.push(`${job.title}: last run failed`)
      else if (job.lastSucceededAt && now.getTime() - new Date(job.lastSucceededAt).getTime() > allowedMs) {
        notes.push(`${job.title}: last worked ${age(minutesSince(job.lastSucceededAt) ?? 0)} ago`)
      }
    }
  } catch (err) {
    notes.push(`runs can’t be read: ${message(err)}`)
  }
  if (notes.length) return { name: 'scheduled jobs', level: 'warn', detail: `${notes.join('; ')}.` }
  return { name: 'scheduled jobs', level: 'ok', detail: 'CRON_SECRET is set, and every job’s last run worked.' }
}

async function databaseCheck(): Promise<HealthCheck> {
  const started = Date.now()
  try {
    const { error } = await createAdminClient().from('shopify_sync_state').select('resource').limit(1)
    if (error) throw error
    return { name: 'database', level: 'ok', detail: `Answered in ${Date.now() - started} ms.` }
  } catch (err) {
    return { name: 'database', level: 'fail', detail: `Not answering: ${message(err)}` }
  }
}

async function outboxCheck(): Promise<HealthCheck> {
  const health = await outboxHealth()
  if (!health.available) return { name: 'deliveries', level: 'warn', detail: `The outbox table can’t be read (is 039_outbox.sql applied?): ${health.error ?? ''}. Emails and CRM pushes are sent once, without retries.` }
  const parts: string[] = []
  let level: HealthLevel = 'ok'
  if (health.dead > 0) {
    level = 'warn'
    parts.push(`${health.dead} gave up after every retry and need a person (admin → Deliveries)`)
  }
  // Rows wait at most a day between tries; anything older than that means the cron isn't running.
  if (health.oldestPendingMinutes != null && health.oldestPendingMinutes > 26 * 60) {
    level = 'warn'
    parts.push(`the oldest waiting delivery is ${age(health.oldestPendingMinutes)} old, so /api/cron/outbox/ may not be running`)
  }
  parts.push(`${health.pending} waiting`)
  return { name: 'deliveries', level, detail: `Emails, Zoho pushes and Meta events: ${parts.join('; ')}.` }
}

async function rateLimitCheck(): Promise<HealthCheck> {
  try {
    const { error } = await createAdminClient().rpc('rate_limit_peek', { p_bucket: 'health-check', p_window_seconds: 60 })
    if (error) throw error
    return { name: 'rate limits', level: 'ok', detail: 'Counted in the database, across instances.' }
  } catch (err) {
    return { name: 'rate limits', level: 'warn', detail: `The shared counter isn’t available (is 038_rate_limits.sql applied?): ${message(err)}. Limits are per server instance until it is.` }
  }
}

async function shopifyCopyCheck(): Promise<HealthCheck> {
  try {
    const { data, error } = await createAdminClient().from('shopify_sync_state').select('resource, updated_at, last_error').in('resource', ['orders_refresh', 'customers_refresh', 'webhooks'])
    if (error) throw error
    const rows = new Map(((data ?? []) as { resource: string; updated_at: string | null; last_error: string | null }[]).map((r) => [r.resource, r]))
    const refreshed = minutesSince(rows.get('orders_refresh')?.updated_at)
    const webhook = minutesSince(rows.get('webhooks')?.updated_at)
    const problems: string[] = []
    if (refreshed == null) problems.push('the copy has never been refreshed')
    else if (refreshed > 12 * 60) problems.push(`the copy was last refreshed ${age(refreshed)} ago, so /api/cron/shopify-sync/ may not be running`)
    if (webhook == null) problems.push('no Shopify webhook has been received since this check was added; confirm the customers/* and orders/* webhooks point at /api/shopify/webhooks/ (with the trailing slash)')
    else if (webhook > 3 * 1440) problems.push(`no Shopify webhook has arrived in ${age(webhook)}`)
    if (problems.length) return { name: 'shopify copy', level: 'warn', detail: `Orders and customers: ${problems.join('; ')}.` }
    return { name: 'shopify copy', level: 'ok', detail: `Refreshed ${age(refreshed!)} ago; last webhook ${age(webhook!)} ago.` }
  } catch (err) {
    return { name: 'shopify copy', level: 'warn', detail: `Could not read the sync state: ${message(err)}` }
  }
}

async function zohoBacklogCheck(): Promise<HealthCheck> {
  try {
    const since = new Date(Date.now() - 14 * 86_400_000).toISOString()
    const settled = new Date(Date.now() - 6 * 3_600_000).toISOString()
    // Site leads only: contractor-page quote requests are not sent to Zoho.
    const { count, error } = await createAdminClient()
      .from('leads')
      .select('id', { count: 'exact', head: true })
      .is('zoho_lead_id', null)
      .is('contractor_id', null)
      .gte('created_at', since)
      .lte('created_at', settled)
    if (error) throw error
    if ((count ?? 0) > 0) return { name: 'zoho', level: 'warn', detail: `${count} lead(s) from the last two weeks are not in Zoho CRM (admin → Deliveries → Leads not in Zoho).` }
    return { name: 'zoho', level: 'ok', detail: 'Every lead from the last two weeks has a Zoho id.' }
  } catch (err) {
    return { name: 'zoho', level: 'warn', detail: `Could not count leads without a Zoho id: ${message(err)}` }
  }
}

async function errorsCheck(): Promise<HealthCheck> {
  try {
    const errors = await recentErrors(new Date(Date.now() - 3_600_000).toISOString(), 20)
    if (!errors.length) return { name: 'errors', level: 'ok', detail: 'No errors in the last hour.' }
    const total = errors.reduce((n, e) => n + e.count, 0)
    const latest = errors[0]
    return {
      name: 'errors',
      level: 'warn',
      detail: `${errors.length} different error(s) in the last hour (${total} today in all). Latest, on ${latest.route ?? latest.path ?? 'an unknown page'}: ${latest.message.slice(0, 160)}`,
    }
  } catch (err) {
    return { name: 'errors', level: 'warn', detail: `Errors can’t be read (is 041_error_events.sql applied?): ${message(err)}. They are still written to the log.` }
  }
}

async function signIn(name: string, work: () => Promise<unknown>, level: HealthLevel): Promise<HealthCheck> {
  try {
    await work()
    return { name, level: 'ok', detail: 'Signed in.' }
  } catch (err) {
    return { name, level, detail: `Sign-in failed: ${message(err)}` }
  }
}

export async function runHealthChecks({ deep = false }: { deep?: boolean } = {}): Promise<HealthReport> {
  const database = await databaseCheck()
  const checks: HealthCheck[] = [settingsCheck(), database]
  // With the database down the rest would only repeat it.
  if (database.level !== 'fail') checks.push(...(await Promise.all([outboxCheck(), rateLimitCheck(), shopifyCopyCheck(), zohoBacklogCheck(), errorsCheck(), jobsCheck()])))
  if (deep) {
    checks.push(
      ...(await Promise.all([
        signIn('gmail sign-in', verifyGmail, 'fail'),
        signIn('zoho sign-in', verifyZohoAccess, 'warn'),
        signIn('shopify sign-in', getShopifyAdminToken, 'warn'),
      ])),
    )
  }
  const down = checks.some((c) => c.level === 'fail')
  const degraded = checks.some((c) => c.level === 'warn')
  return { ok: !down, status: down ? 'down' : degraded ? 'degraded' : 'ok', at: new Date().toISOString(), checks }
}

// ─── Liveness, for a public uptime monitor ───

let lastPing: { at: number; ok: boolean } | null = null

/**
 * Can the site reach its database? Cached for 15 seconds, so a flood of
 * requests to the public endpoint is one query at most every 15 seconds.
 */
export async function isAlive(): Promise<boolean> {
  if (lastPing && Date.now() - lastPing.at < 15_000) return lastPing.ok
  const ok = (await databaseCheck()).level === 'ok'
  lastPing = { at: Date.now(), ok }
  return ok
}
