// Shared setup for the tests in this folder. See tests/README.md.
import { randomUUID } from 'node:crypto'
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
    // 039_outbox.sql: rows that are due (or whose lock ran out) become 'sending' under a new claim token.
    // A row cut off on its last attempt is dead, not claimed again; each claim gets its own token.
    outbox_claim: ({ p_ids = null, p_limit = 25, p_lock_seconds = 300 }, db) => {
      const now = new Date().toISOString()
      for (const r of db.rows('outbox')) {
        if (r.status === 'sending' && r.locked_until < now && r.attempts >= r.max_attempts && (!p_ids || p_ids.includes(r.id))) {
          Object.assign(r, { status: 'dead', locked_until: null, claim_token: null, last_error: `${r.last_error ? `${r.last_error} / ` : ''}cut off during its last attempt`, updated_at: now })
        }
      }
      const due = db
        .rows('outbox')
        .filter((r) => (r.status === 'pending' && r.next_attempt_at <= now) || (r.status === 'sending' && r.locked_until < now && r.attempts < r.max_attempts))
        .filter((r) => !p_ids || p_ids.includes(r.id))
        .sort((a, b) => (a.next_attempt_at < b.next_attempt_at ? -1 : 1))
        .slice(0, p_limit)
      // The attempt is counted when the worker starts the row, not here.
      for (const r of due) Object.assign(r, { status: 'sending', locked_until: new Date(Date.now() + p_lock_seconds * 1000).toISOString(), claim_token: randomUUID(), updated_at: now })
      return structuredClone(due)
    },
    // 039_outbox.sql: a submission and its outbox jobs, in one step (either both or neither).
    insert_with_outbox: ({ p_table, p_row, p_jobs = [] }, db) => {
      if (!['leads', 'warranty_registrations', 'warranty_claims', 'warranty_transfers'].includes(p_table)) throw new Error(`insert_with_outbox: ${p_table} takes no submissions`)
      const missing = (db.missingColumns[p_table] ?? []).find((c) => c in p_row)
      if (missing) throw Object.assign(new Error(`insert_with_outbox: no column ${p_table}.${missing}`), { code: '42703' })
      if (db.failNextSubmission) {
        db.failNextSubmission = false
        throw Object.assign(new Error('fake: the database went away mid-transaction'), { code: '08006' })
      }
      for (const cols of db.unique[p_table] || []) {
        if (cols.every((c) => p_row[c] != null) && db.rows(p_table).some((r) => cols.every((c) => r[c] === p_row[c]))) throw Object.assign(new Error(`duplicate key on ${cols.join(',')}`), { code: '23505' })
      }
      const now = new Date().toISOString()
      const saved = { created_at: now, ...structuredClone(p_row) }
      const outbox = db.rows('outbox')
      const ids = []
      const added = []
      for (const j of p_jobs) {
        if (j.dedupe_key && outbox.some((r) => r.dedupe_key === j.dedupe_key)) continue
        const id = randomUUID()
        added.push({ id, status: 'pending', attempts: 0, next_attempt_at: now, locked_until: null, last_error: null, result: null, sent_at: null, created_at: now, updated_at: now, claim_token: null, ...structuredClone(j), max_attempts: j.max_attempts ?? 10 })
        ids.push(id)
      }
      db.rows(p_table).push(saved)
      outbox.push(...added)
      return { row: structuredClone(saved), outbox_ids: ids }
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
    // 047_credential_fencing.sql: the new password, a new version, and no sessions, in one step.
    // 055_pro_password_provenance.sql adds p_proven: recorded as password_set_at (now, or null).
    pro_set_password: ({ p_user, p_hash, p_proven = false }, db) => {
      const user = db.rows('pro_users').find((u) => u.id === p_user)
      if (!user) throw new Error('pro_set_password: no such account')
      const now = new Date().toISOString()
      Object.assign(user, { password_hash: p_hash, password_set_at: p_proven ? now : null, credential_version: (user.credential_version ?? 0) + 1, last_login_at: now })
      const sessions = db.rows('pro_sessions')
      const keep = sessions.filter((r) => r.pro_user_id !== p_user)
      sessions.length = 0
      sessions.push(...keep)
      return user.credential_version
    },
    // 047_credential_fencing.sql: a reset link used and the password written in one step, only
    // while the account's version is still the link's.
    pro_reset_password: ({ p_token_hash, p_hash }, db) => {
      const now = new Date().toISOString()
      const link = db.rows('pro_magic_links').find((l) => l.token_hash === p_token_hash && !l.used_at && l.expires_at > now)
      if (!link) return null
      link.used_at = now
      const user = db.rows('pro_users').find((u) => u.email === link.email)
      if (!user || (link.credential_version != null && link.credential_version !== (user.credential_version ?? 0))) return null
      // 055: a link proves the email (password_set_at), and the other links stop by expiry (used_at
      // means someone opened one).
      Object.assign(user, { password_hash: p_hash, password_set_at: now, credential_version: (user.credential_version ?? 0) + 1, last_login_at: now })
      const sessions = db.rows('pro_sessions')
      const keep = sessions.filter((r) => r.pro_user_id !== user.id)
      sessions.length = 0
      sessions.push(...keep)
      for (const l of db.rows('pro_magic_links')) if (l.email === link.email && !l.used_at && l.expires_at > now) l.expires_at = now
      return { user_id: user.id, email: link.email, version: user.credential_version }
    },
    // 055_pro_password_provenance.sql: someone opened a link sent to the account's email. A password
    // nobody proved goes, with every session, and the credential version goes up.
    pro_secure_link_sign_in: ({ p_user }, db) => {
      const user = db.rows('pro_users').find((u) => u.id === p_user)
      if (!user) return null
      if (user.password_hash && !user.password_set_at) {
        Object.assign(user, { password_hash: null, credential_version: (user.credential_version ?? 0) + 1 })
        const sessions = db.rows('pro_sessions')
        const keep = sessions.filter((r) => r.pro_user_id !== p_user)
        sessions.length = 0
        sessions.push(...keep)
      }
      return user.credential_version ?? 0
    },
    // 048_audited_changes.sql: only the patched columns, only while the row still has `expected`,
    // and the change-log line in the same step (a log line the table refuses undoes the change).
    pricing_change: ({ p_table, p_id, p_patch, p_expected = {}, p_log }, db) => {
      if (!['contractors', 'pricing_settings'].includes(p_table)) throw new Error(`pricing_change: ${p_table} is not a logged table`)
      const row = db.rows(p_table).find((r) => String(r.id) === String(p_id))
      if (!row) return false
      for (const [k, v] of Object.entries(p_expected ?? {})) if ((row[k] ?? null) !== (v ?? null)) return false
      if (!['settings', 'cost', 'tier', 'contractor'].includes(p_log.subject)) throw Object.assign(new Error('pricing_log_subject_check'), { code: '23514' })
      Object.assign(row, structuredClone(p_patch))
      db.rows('pricing_log').push({ id: db.rows('pricing_log').length + 1, at: new Date().toISOString(), ...structuredClone(p_log) })
      return true
    },
    // 043_quote_rules.sql: a request for staff, the quote marked, and its email, together. 049: a
    // specialist request marks it 'specialist', an order on terms 'terms' when it had no reason yet.
    quote_handoff: ({ p_quote, p_event, p_jobs = [] }, db) => {
      const q = db.rows('quotes').find((r) => r.id === p_quote && ['open', 'checkout'].includes(r.status))
      if (!q) return null
      const now = new Date().toISOString()
      const request = p_event?.data?.request
      const handoff = request === 'specialist' ? 'specialist' : request === 'terms_order' ? (q.handoff ?? 'terms') : (q.handoff ?? 'incomplete')
      if (handoff !== q.handoff) Object.assign(q, { handoff, updated_at: now })
      db.rows('quote_events').push({ id: db.rows('quote_events').length + 1, quote_id: p_quote, at: now, kind: 'handoff', actor: p_event.actor, summary: p_event.summary, data: p_event.data ?? null })
      const outbox = db.rows('outbox')
      const ids = []
      for (const j of p_jobs) {
        if (j.dedupe_key && outbox.some((r) => r.dedupe_key === j.dedupe_key)) continue
        const id = randomUUID()
        outbox.push({ id, status: 'pending', attempts: 0, max_attempts: 10, next_attempt_at: now, locked_until: null, last_error: null, result: null, sent_at: null, created_at: now, updated_at: now, ...structuredClone(j) })
        ids.push(id)
      }
      return { quote: structuredClone(q), outbox_ids: ids }
    },
    // 043_quote_rules.sql: an order linked to a quote by hand, with its project and history line, together.
    quote_link_order: ({ p_quote, p_order, p_actor, p_summary, p_data = null }, db) => {
      if (db.rows('quotes').some((q) => q.shopify_order_id === p_order && q.id !== p_quote)) return 'order_taken'
      const q = db.rows('quotes').find((r) => r.id === p_quote && !r.shopify_order_id)
      if (!q) return 'quote_has_order'
      const placed = db.rows('shopify_orders').find((o) => o.shopify_id === p_order)?.shopify_created_at
      const now = new Date().toISOString()
      Object.assign(q, { status: 'ordered', shopify_order_id: p_order, ordered_at: placed ?? now, shopify_draft_order_id: null, invoice_url: null, draft_revision: null, updated_at: now })
      db.rows('quote_events').push({ id: db.rows('quote_events').length + 1, quote_id: p_quote, at: now, kind: 'ordered', actor: p_actor, summary: p_summary, data: { ...(p_data ?? {}), shopify_order_id: p_order, manual: true } })
      if (q.project_id) {
        const links = db.rows('contractor_project_orders')
        if (!links.some((l) => l.project_id === q.project_id && l.shopify_order_id === p_order)) links.push({ project_id: q.project_id, shopify_order_id: p_order, linked_by: p_actor, linked_at: now })
        const project = db.rows('contractor_projects').find((p) => p.id === q.project_id)
        if (project && ['lead', 'quoted', 'won'].includes(project.stage)) Object.assign(project, { stage: 'ordered', updated_at: now })
      }
      return 'linked'
    },
    // 062_order_shipment_notices.sql: the shipment email queued and its boxes claimed together, or
    // nothing changed when any box was already claimed (the SQL holds a per-order lock; a fake call runs whole).
    order_shipment_notice: ({ p_order, p_fulfillments = [], p_job }, db) => {
      if (!p_order || !p_fulfillments?.length) return { status: 'empty' }
      const notices = db.rows('order_shipment_notices')
      const taken = notices.filter((n) => p_fulfillments.includes(n.fulfillment_id)).map((n) => n.fulfillment_id)
      if (taken.length) return { status: 'taken', taken }
      const outbox = db.rows('outbox')
      const now = new Date().toISOString()
      let id = null
      if (!(p_job.dedupe_key && outbox.some((r) => r.dedupe_key === p_job.dedupe_key))) {
        id = randomUUID()
        outbox.push({ id, status: 'pending', attempts: 0, next_attempt_at: now, locked_until: null, last_error: null, result: null, sent_at: null, created_at: now, updated_at: now, claim_token: null, ...structuredClone(p_job), max_attempts: p_job.max_attempts ?? 10 })
      }
      for (const f of p_fulfillments) notices.push({ fulfillment_id: f, order_shopify_id: p_order, outbox_id: id, created_at: now })
      return id ? { status: 'queued', outbox_id: id } : { status: 'duplicate' }
    },
    // 060_warranty_review.sql: the review is on.
    warranty_review_on: () => true,
    // 060_warranty_review.sql: one review step. Only from a status in p_from; p_cancel's outbox rows
    // are taken back only while none has gone; the patch (review columns only), the outbox jobs and
    // the timeline line together.
    warranty_review_step: ({ p_id, p_from, p_patch = {}, p_jobs = [], p_event = null, p_cancel = null }, db) => {
      const allowed = ['status', 'reviewed_at', 'reviewed_by_email', 'reviewed_by_name', 'approved_at', 'info_requested_at', 'info_request', 'resubmitted_at', 'not_approved_at', 'not_approved_reason', 'before_photo_urls', 'after_photo_urls', 'photo_urls', 'order_number', 'order_check', 'order_checked_at', 'order_shopify_id']
      for (const k of Object.keys(p_patch ?? {})) if (!allowed.includes(k)) throw Object.assign(new Error(`warranty_review_step: ${k} is not a review column`), { code: '22023' })
      const row = db.rows('warranty_registrations').find((r) => r.id === p_id)
      if (!row) return { ok: false, reason: 'not_found' }
      const was = row.status ?? 'submitted'
      if (!p_from.includes(was)) return { ok: false, reason: 'status', status: row.status ?? null }
      const now = new Date().toISOString()
      if (p_cancel?.length) {
        const rows = db.rows('outbox').filter((r) => p_cancel.includes(r.id))
        // One that's gone (sent emails are deleted after 30 days) counts as sent.
        if (rows.length < new Set(p_cancel).size || rows.some((r) => !['pending', 'dead', 'dismissed'].includes(r.status))) return { ok: false, reason: 'sent', status: was }
        for (const r of rows) if (['pending', 'dead'].includes(r.status)) Object.assign(r, { status: 'dismissed', locked_until: null, updated_at: now, result: { dismissed_by: 'warranty review: approval undone', dismissed_at: now } })
      }
      Object.assign(row, structuredClone(p_patch ?? {}))
      const outbox = db.rows('outbox')
      const ids = []
      for (const j of p_jobs ?? []) {
        if (j.dedupe_key && outbox.some((r) => r.dedupe_key === j.dedupe_key)) continue
        const id = randomUUID()
        outbox.push({ id, status: 'pending', attempts: 0, next_attempt_at: now, locked_until: null, last_error: null, result: null, sent_at: null, created_at: now, updated_at: now, claim_token: null, ...structuredClone(j), max_attempts: j.max_attempts ?? 10 })
        ids.push(id)
      }
      if (p_event) {
        db.rows('warranty_review_events').push({
          id: randomUUID(),
          registration_id: p_id,
          kind: p_event.kind,
          actor_type: p_event.actor_type ?? 'staff',
          actor_email: p_event.actor_email ?? null,
          actor_name: p_event.actor_name ?? null,
          note: p_event.note ?? null,
          detail: { ...structuredClone(p_event.detail ?? {}), outbox_ids: ids, from: was },
          created_at: now,
        })
      }
      return { ok: true, row: structuredClone(row), outbox_ids: ids, was }
    },
    // 046_scheduled_jobs.sql: one run of a job at a time, and (for an untrusted caller, who passes the
    // slot it is in) one run per slot, with at most p_max_tries tries, p_retry_seconds apart.
    scheduled_job_begin: ({ p_job, p_slot = null, p_max_tries = 1, p_retry_seconds = 0, p_lock_seconds = 300, p_trigger, p_run_by = null }, db) => {
      const rows = db.rows('scheduled_jobs')
      let row = rows.find((r) => r.job === p_job)
      if (!row) rows.push((row = { job: p_job, last_started_at: null, last_finished_at: null, last_succeeded_at: null, last_status: null, last_trigger: null, last_run_by: null, last_result: null, locked_until: null, run_token: null, slot_at: null, slot_tries: 0, slot_done: false, run_slot: null }))
      const now = Date.now()
      if (row.locked_until && Date.parse(row.locked_until) > now) return { decision: 'busy', next_at: row.locked_until }
      let tries = 1
      if (p_slot && row.slot_at && Date.parse(row.slot_at) === Date.parse(p_slot)) {
        if (row.slot_done || row.slot_tries >= Math.max(p_max_tries ?? 1, 1)) return { decision: 'not_due', next_at: null }
        const retryAt = row.last_started_at ? Date.parse(row.last_started_at) + (p_retry_seconds ?? 0) * 1000 : 0
        if (retryAt > now) return { decision: 'not_due', next_at: new Date(retryAt).toISOString() }
        tries = row.slot_tries + 1
      }
      const token = randomUUID()
      Object.assign(row, {
        last_started_at: new Date(now).toISOString(),
        last_finished_at: null,
        last_status: 'running',
        last_trigger: p_trigger === 'manual' ? 'manual' : 'schedule',
        last_run_by: p_run_by,
        last_result: null,
        locked_until: new Date(now + Math.max(p_lock_seconds ?? 300, 30) * 1000).toISOString(),
        run_token: token,
        ...(p_slot ? { slot_at: p_slot, slot_tries: tries, slot_done: false } : {}),
        run_slot: p_slot,
      })
      return { decision: 'run', token }
    },
    scheduled_job_finish: ({ p_job, p_token, p_ok, p_result = null }, db) => {
      const row = db.rows('scheduled_jobs').find((r) => r.job === p_job && r.run_token === p_token)
      if (!row) return false
      const now = new Date().toISOString()
      const slotDone = p_ok && row.run_slot && row.slot_at && Date.parse(row.run_slot) === Date.parse(row.slot_at)
      Object.assign(row, { last_finished_at: now, last_status: p_ok ? 'ok' : 'failed', last_succeeded_at: p_ok ? now : row.last_succeeded_at, last_result: p_result, locked_until: null, slot_done: slotDone ? true : row.slot_done })
      return true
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
