// Shared setup for the tests in this folder. See tests/README.md.
import { createFakeDb } from '../docs/statecharts/replay/fake-supabase.mjs'

/** The Postgres functions the app calls with rpc(), played in memory (the SQL is in supabase/migrations). */
export function fakeFunctions() {
  const windowStart = (seconds) => Math.floor(Date.now() / (seconds * 1000)) * seconds
  return {
    // 038_rate_limits.sql
    rate_limit_hit: ({ p_bucket, p_window_seconds, p_cost = 1 }, db) => {
      const rows = db.rows('rate_limits')
      const start = windowStart(p_window_seconds)
      let row = rows.find((r) => r.bucket === p_bucket && r.window_start === start)
      if (!row) rows.push((row = { bucket: p_bucket, window_start: start, hits: 0 }))
      row.hits += p_cost
      return row.hits
    },
    rate_limit_peek: ({ p_bucket, p_window_seconds }, db) =>
      db.rows('rate_limits').find((r) => r.bucket === p_bucket && r.window_start === windowStart(p_window_seconds))?.hits ?? 0,
    // 039_outbox.sql: rows that are due (or whose lock ran out) become 'sending', one more attempt counted.
    outbox_claim: ({ p_ids = null, p_limit = 25, p_lock_seconds = 300 }, db) => {
      const now = new Date().toISOString()
      const due = db
        .rows('outbox')
        .filter((r) => (r.status === 'pending' && r.next_attempt_at <= now) || (r.status === 'sending' && r.locked_until < now))
        .filter((r) => !p_ids || p_ids.includes(r.id))
        .sort((a, b) => (a.next_attempt_at < b.next_attempt_at ? -1 : 1))
        .slice(0, p_limit)
      for (const r of due) Object.assign(r, { status: 'sending', attempts: r.attempts + 1, locked_until: new Date(Date.now() + p_lock_seconds * 1000).toISOString(), updated_at: now })
      return structuredClone(due)
    },
    // 041_error_events.sql: one row per distinct error per day, counted.
    error_event_record: (args, db) => {
      const day = new Date().toISOString().slice(0, 10)
      const rows = db.rows('error_events')
      let row = rows.find((r) => r.fingerprint === args.p_fingerprint && r.day === day)
      const now = new Date().toISOString()
      if (!row) rows.push((row = { fingerprint: args.p_fingerprint, day, source: args.p_source, message: args.p_message, digest: args.p_digest, path: args.p_path, route: args.p_route, method: args.p_method, stack: args.p_stack, count: 0, first_seen_at: now }))
      row.count += 1
      row.last_seen_at = now
      if (args.p_path) row.path = args.p_path
      return row.count
    },
    rate_limit_clear: ({ p_bucket }, db) => {
      const rows = db.rows('rate_limits')
      const keep = rows.filter((r) => r.bucket !== p_bucket)
      rows.length = 0
      rows.push(...keep)
      return null
    },
  }
}

/**
 * A fresh fake world on globalThis.__cs: the database (tables as given), sent mail, queued after()
 * work, cookies and request headers. fetch is replaced with `fetch` (default: Turnstile says yes and
 * anything else is refused, so a test can't reach the network by accident).
 */
export function setup({ tables = {}, unique = {}, functions = {}, fetch } = {}) {
  const db = createFakeDb({ tables, unique, functions: { ...fakeFunctions(), ...functions } })
  // Column defaults the app relies on (the database fills these in).
  db.hooks.before.push(({ table, op, query }) => {
    if (op !== 'insert' && op !== 'upsert') return
    const now = new Date().toISOString()
    if (table === 'outbox') query.payload = query.payload.map((r) => ({ status: 'pending', attempts: 0, max_attempts: 10, next_attempt_at: now, locked_until: null, last_error: null, result: null, sent_at: null, created_at: now, updated_at: now, ...r }))
    else query.payload = query.payload.map((r) => ({ created_at: now, ...r }))
  })
  globalThis.__cs = { db, mail: [], mailFails: false, after: [], cookies: new Map(), headers: new Headers(), fetched: [] }
  globalThis.fetch = async (url, init) => {
    globalThis.__cs.fetched.push({ url: String(url), init })
    if (fetch) {
      const answer = await fetch(String(url), init)
      if (answer) return answer
    }
    if (String(url).includes('challenges.cloudflare.com/turnstile')) return json({ success: true })
    throw new Error(`test: unexpected network call to ${url}`)
  }
  return db
}

export const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** A request the routes accept: a standard Request with the nextUrl and cookies NextRequest adds. */
export function request(path, { method = 'GET', body, headers = {}, cookies = {}, ip = '203.0.113.9', origin = 'https://crazyseal.com' } = {}) {
  const url = `https://crazyseal.com${path}`
  const h = new Headers({ 'x-forwarded-for': ip, ...headers })
  if (origin && !h.has('origin') && method !== 'GET') h.set('origin', origin)
  if (body !== undefined && !h.has('content-type')) h.set('content-type', 'application/json')
  const jar = new Map(Object.entries(cookies))
  if (jar.size) h.set('cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '))
  const req = new Request(url, { method, headers: h, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) })
  return Object.assign(req, {
    nextUrl: new URL(url),
    cookies: { get: (name) => (jar.has(name) ? { name, value: jar.get(name) } : undefined), has: (name) => jar.has(name) },
  })
}

export const post = (route, path, body, opts = {}) => route(request(path, { method: 'POST', body, ...opts }))

/** Runs the work routes queued with after(), as Next.js does once the response is sent. */
export async function runAfter() {
  for (const task of globalThis.__cs.after.splice(0)) await task()
}

export const mail = () => globalThis.__cs.mail
