import { createHash, randomUUID } from 'node:crypto'
import { createAdminClient } from '@/lib/supabase/admin'

/**
 * Error tracking. Every error the server throws while handling a request ends
 * up here, from src/instrumentation.ts (pages, routes, server actions).
 *
 * Each report is:
 *   1. written to the log as one line of JSON (Vercel's logs and any log
 *      drain can search and alert on "cs_error");
 *   2. counted in error_events (041_error_events.sql), one row per distinct
 *      error per day, which the admin's Deliveries page and the health check
 *      read;
 *   3. sent to Sentry when SENTRY_DSN is set, with no SDK: one small HTTP
 *      call, so nothing else in the app changes if it is added or removed.
 *
 * What a report holds is only the error's class or code (TypeError, 23505,
 * PGRST116), the route that failed (its template, e.g. /quote/[token]) and
 * Next.js's digest when it has the digest's form. Never the error's message or
 * stack, the page's address, the request body, cookies or headers: any of
 * those can carry a customer's name, address or a secret, and no scrubbing
 * catches every case. The digest is what links a report to what a visitor saw.
 *
 * Reporting never throws and never holds a response up for long: each step
 * has its own short timeout and its own catch.
 */

export interface ErrorReport {
  source: 'server' | 'client'
  /** The error's class or code (errorKind), never its message. */
  kind: string
  /** The short id Next.js shows the visitor on the error page, to match a complaint to a report. */
  digest?: string | null
  /** The route that failed, as its template, e.g. /api/leads/route or /portal/(app)/quotes/[id] (render). */
  route?: string | null
  method?: string | null
}

// At most this many reports a minute from one server instance: a page that fails on every
// request must not turn into a flood of database writes and Sentry calls.
const PER_MINUTE = 40
let windowStart = 0
let inWindow = 0
let dropped = 0

function allowed(): boolean {
  const now = Date.now()
  if (now - windowStart > 60_000) {
    if (dropped) console.error(JSON.stringify({ cs_error: 'reports_dropped', count: dropped }))
    windowStart = now
    inWindow = 0
    dropped = 0
  }
  if (inWindow >= PER_MINUTE) {
    dropped++
    return false
  }
  inWindow++
  return true
}

/**
 * What kind of error it is, without anything it says: its code when it has a
 * short one (a Postgres or PostgREST code, a Node error code), else its class
 * name when it looks like one (TypeError, ChunkLoadError), else "Error".
 */
export function errorKind(error: unknown): string {
  const e = (error && typeof error === 'object' ? error : {}) as { code?: unknown; name?: unknown }
  if (typeof e.code === 'string' && /^[A-Z0-9_]{2,40}$/i.test(e.code) && /[0-9_]|^[A-Z0-9]+$/.test(e.code)) return e.code
  if (typeof e.code === 'number' && Number.isInteger(e.code)) return String(e.code)
  if (typeof e.name === 'string' && /^[A-Z][A-Za-z0-9]{0,60}(?:Error|Exception)$/.test(e.name)) return e.name
  return 'Error'
}

/** The route as given (a template from Next.js), trimmed to its expected characters. */
function cleanRoute(route: string | null | undefined): string | null {
  if (!route) return null
  return /^[A-Za-z0-9/._\-[\]()@ ]{1,300}$/.test(route) ? route : null
}

/**
 * Next.js's error digest is a number (or a short hex/alphanumeric code). The
 * browser sends it, so anything else in that field is not a digest and is
 * dropped rather than stored, logged and tagged.
 */
export function cleanDigest(digest: unknown): string | null {
  const value = typeof digest === 'string' ? digest.trim() : typeof digest === 'number' ? String(digest) : ''
  return /^[A-Za-z0-9@_-]{1,64}$/.test(value) ? value : null
}

export function fingerprint(report: Pick<ErrorReport, 'source' | 'kind' | 'route'>): string {
  // The same kind of error on the same route is the same error.
  return createHash('sha256').update(`${report.source}|${report.route ?? ''}|${report.kind}`).digest('hex').slice(0, 32)
}

async function record(report: ErrorReport, print: string): Promise<void> {
  const { error } = await createAdminClient()
    .rpc('error_event_record', {
      p_fingerprint: print,
      p_source: report.source,
      p_message: report.kind,
      p_digest: report.digest ?? null,
      p_path: null,
      p_route: report.route ?? null,
      p_method: report.method ?? null,
      p_stack: null,
    })
    .abortSignal(AbortSignal.timeout(3000))
  if (error) throw new Error(error.message)
}

/** Sentry's envelope endpoint, from a DSN like https://<key>@o123.ingest.sentry.io/456. Null when unset or malformed. */
export function sentryEndpoint(dsn: string | undefined): { url: string; dsn: string } | null {
  if (!dsn) return null
  try {
    const u = new URL(dsn)
    const project = u.pathname.replace(/^\/+|\/+$/g, '')
    if (!u.username || !project) return null
    return { url: `${u.protocol}//${u.host}/api/${project}/envelope/`, dsn }
  } catch {
    return null
  }
}

async function sendToSentry(report: ErrorReport, print: string): Promise<void> {
  const target = sentryEndpoint(process.env.SENTRY_DSN)
  if (!target) return
  const eventId = randomUUID().replace(/-/g, '')
  const event = {
    event_id: eventId,
    timestamp: Date.now() / 1000,
    platform: 'javascript',
    level: 'error',
    environment: process.env.VERCEL_ENV || process.env.NODE_ENV || 'development',
    release: process.env.VERCEL_GIT_COMMIT_SHA || undefined,
    server_name: 'crazyseal.com',
    fingerprint: [print],
    tags: { source: report.source, route: report.route ?? 'unknown', digest: report.digest ?? 'none', method: report.method ?? 'unknown' },
    transaction: report.route ?? undefined,
    exception: { values: [{ type: report.kind, value: report.kind }] },
  }
  const body = [JSON.stringify({ event_id: eventId, dsn: target.dsn, sent_at: new Date().toISOString() }), JSON.stringify({ type: 'event' }), JSON.stringify(event)].join('\n')
  const res = await fetch(target.url, { method: 'POST', headers: { 'Content-Type': 'application/x-sentry-envelope' }, body, signal: AbortSignal.timeout(3000) })
  if (!res.ok) throw new Error(`Sentry answered ${res.status}`)
}

/** Reports one error. Never throws. */
export async function reportError(input: ErrorReport): Promise<void> {
  try {
    const report: ErrorReport = {
      source: input.source,
      kind: /^[A-Za-z0-9_]{1,64}$/.test(String(input.kind)) ? String(input.kind) : 'Error',
      digest: cleanDigest(input.digest),
      route: cleanRoute(input.route),
      method: input.method && /^[A-Z]{3,10}$/i.test(String(input.method)) ? String(input.method).toUpperCase() : null,
    }
    const print = fingerprint(report)
    // Always in the log, even when the rest is rate-limited away.
    console.error(JSON.stringify({ cs_error: report.source, fingerprint: print, kind: report.kind, digest: report.digest, route: report.route, method: report.method }))
    if (!allowed()) return
    const results = await Promise.allSettled([record(report, print), sendToSentry(report, print)])
    const names = ['error_events', 'Sentry']
    results.forEach((r, i) => {
      if (r.status === 'rejected') console.error(JSON.stringify({ cs_error: 'report_failed', to: names[i], why: errorKind(r.reason) }))
    })
  } catch (err) {
    console.error(JSON.stringify({ cs_error: 'reporting_failed', why: errorKind(err) }))
  }
}

/** For tests. */
export function resetErrorReporting(): void {
  windowStart = 0
  inWindow = 0
  dropped = 0
}

// ─── For the admin and the health check ───

export interface RecentError {
  fingerprint: string
  source: 'server' | 'client'
  message: string
  digest: string | null
  path: string | null
  route: string | null
  count: number
  first_seen_at: string
  last_seen_at: string
}

/** Distinct errors seen since `sinceIso`, newest first. Throws when the table can't be read. */
export async function recentErrors(sinceIso: string, limit = 50): Promise<RecentError[]> {
  const { data, error } = await createAdminClient()
    .from('error_events')
    .select('fingerprint, source, message, digest, path, route, count, first_seen_at, last_seen_at')
    .gte('last_seen_at', sinceIso)
    .order('last_seen_at', { ascending: false })
    .limit(limit)
  if (error) throw new Error(error.message)
  return (data ?? []) as RecentError[]
}
