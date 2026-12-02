import { createHash, randomUUID } from 'node:crypto'
import { createAdminClient } from '@/lib/supabase/admin'

/**
 * Error tracking. Every error the site throws ends up here: server errors
 * from src/instrumentation.ts (pages, routes, server actions), and errors in
 * the browser from the error pages by way of /api/errors/.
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
 * Reporting never throws and never holds a response up for long: each step
 * has its own short timeout and its own catch. What is stored is the error's
 * message and stack and the page's path. Never the query string, the request
 * body, cookies or headers: those carry customers' details and secrets
 * (quote and certificate links keep a token in the URL).
 */

export interface ErrorReport {
  source: 'server' | 'client'
  message: string
  stack?: string | null
  /** The short id Next.js shows the visitor on the error page, to match a complaint to a report. */
  digest?: string | null
  /** The page's path, without its query string. */
  path?: string | null
  /** The route that failed, e.g. /api/leads/route or /portal/(app)/quotes/[id]/page. */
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

/** Secrets that show up in URLs and messages: long tokens, emails, things after ?t= or token=. */
export function scrub(text: string): string {
  return text
    // In a URL: ?t=…, &code=…
    .replace(/([?&](?:t|code)=)[^&\s"'<>]+/gi, '$1[removed]')
    // Anywhere: token=…, password: "…", Authorization: Bearer …
    .replace(/\b((?:access_|refresh_)?token|api_?key|key|secret|signature|password|grant|authorization)(["']?\s*[=:]\s*["']?)(?:bearer\s+)?[^&\s"'<>,;]+/gi, '$1$2[removed]')
    .replace(/\b[0-9a-f]{32,}\b/gi, '[removed]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    // Phone numbers: (813) 555-0199, 813-555-0199, +1 813 555 0199, 8135550199.
    .replace(/(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\b\d{3})[\s.-]?\d{3}[\s.-]?\d{4}\b/g, '[phone]')
    // A street address: a house number followed by words and a street type.
    .replace(/\b\d{1,6}\s+(?:[A-Za-z0-9.'-]+\s+){0,4}(?:street|st|avenue|ave|road|rd|drive|dr|lane|ln|boulevard|blvd|court|ct|circle|cir|way|place|pl|highway|hwy|parkway|pkwy|terrace|trail|trl)\b\.?/gi, '[address]')
    // Any other long run of digits (card, account or order references).
    .replace(/\b\d{9,}\b/g, '[number]')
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

export function cleanPath(path: string | null | undefined): string | null {
  if (!path) return null
  // Path only, with the secret part of token links taken out.
  const bare = path.split('?')[0].split('#')[0].slice(0, 500)
  return bare
    .replace(/(\/quote\/)[^/]+/i, '$1[token]')
    .replace(/(\/api\/quotes\/)[^/]+/i, '$1[token]')
    .replace(/[0-9a-f]{32,}/gi, '[removed]')
    // Anything in a path that looks like personal data (an email in /customers/<email>, a phone).
    .split('/')
    .map((part) => (part && scrub(decodeSafe(part)) !== decodeSafe(part) ? '[removed]' : part))
    .join('/')
}

function decodeSafe(part: string): string {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

export function fingerprint(report: ErrorReport): string {
  // Where it came from and what it said, with numbers and ids flattened so
  // "order 1234 not found" and "order 5678 not found" are the same error.
  const shape = report.message.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, '<id>').replace(/\d+/g, '<n>').slice(0, 300)
  const top = (report.stack ?? '').split('\n').slice(1, 3).join('|').replace(/:\d+:\d+/g, '')
  return createHash('sha256').update(`${report.source}|${report.route ?? ''}|${shape}|${top}`).digest('hex').slice(0, 32)
}

async function record(report: ErrorReport, print: string): Promise<void> {
  const { error } = await createAdminClient()
    .rpc('error_event_record', {
      p_fingerprint: print,
      p_source: report.source,
      p_message: report.message,
      p_digest: report.digest ?? null,
      p_path: report.path ?? null,
      p_route: report.route ?? null,
      p_method: report.method ?? null,
      p_stack: report.stack ?? null,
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
  const frames = (report.stack ?? '')
    .split('\n')
    .slice(1, 40)
    .map((line) => /at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/.exec(line.trim()))
    .filter((m): m is RegExpExecArray => Boolean(m))
    .map((m) => ({ function: m[1] || '<anonymous>', filename: m[2], lineno: Number(m[3]), colno: Number(m[4]) }))
    .reverse()
  const event = {
    event_id: eventId,
    timestamp: Date.now() / 1000,
    platform: 'javascript',
    level: 'error',
    environment: process.env.VERCEL_ENV || process.env.NODE_ENV || 'development',
    release: process.env.VERCEL_GIT_COMMIT_SHA || undefined,
    server_name: 'crazyseal.com',
    fingerprint: [print],
    tags: { source: report.source, route: report.route ?? 'unknown', digest: report.digest ?? 'none' },
    transaction: report.route ?? report.path ?? undefined,
    request: report.path ? { url: `https://crazyseal.com${report.path}`, method: report.method ?? undefined } : undefined,
    exception: { values: [{ type: 'Error', value: report.message, stacktrace: frames.length ? { frames } : undefined }] },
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
      message: scrub(String(input.message || 'Unknown error')).slice(0, 1000),
      stack: input.stack ? scrub(String(input.stack)).slice(0, 6000) : null,
      digest: cleanDigest(input.digest),
      path: cleanPath(input.path),
      route: input.route ? scrub(String(input.route)).slice(0, 300) : null,
      method: input.method ? String(input.method).slice(0, 10).toUpperCase() : null,
    }
    const print = fingerprint(report)
    // Always in the log, even when the rest is rate-limited away.
    console.error(JSON.stringify({ cs_error: report.source, fingerprint: print, message: report.message, digest: report.digest, path: report.path, route: report.route, method: report.method }))
    if (!allowed()) return
    const results = await Promise.allSettled([record(report, print), sendToSentry(report, print)])
    const names = ['error_events', 'Sentry']
    results.forEach((r, i) => {
      if (r.status === 'rejected') console.error(JSON.stringify({ cs_error: 'report_failed', to: names[i], why: String(r.reason?.message ?? r.reason).slice(0, 200) }))
    })
  } catch (err) {
    console.error('[errors] reporting failed', err)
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
