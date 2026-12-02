// The scheduled jobs (/api/cron/*) in both modes:
//   - CRON_SECRET set: only a call carrying it runs a job;
//   - CRON_SECRET unset ("open mode"): any call is accepted, but a job runs no more often than its
//     minimum interval since its last success, kept in the database; other calls do nothing.
// One run of a job at a time in both. Plus the developer-only Run now, the job list the admin
// shows, and the health check's warning while the secret is unset.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { setup, request, post } from '../helpers.mjs'

process.env.PORTAL_SESSION_SECRET = 'test-session-secret-that-is-long-enough-123'
process.env.PORTAL_ADMIN_USERS = 'eric@companyengineers.com|Eric|salt:hash'
for (const name of ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'TURNSTILE_SECRET_KEY', 'GMAIL_CLIENT_ID', 'GMAIL_CLIENT_SECRET', 'GMAIL_REFRESH_TOKEN', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY']) process.env[name] ||= 'set'

const routes = {
  outbox: (await import('@/app/api/cron/outbox/route')).GET,
  'shopify-sync': (await import('@/app/api/cron/shopify-sync/route')).GET,
  maintenance: (await import('@/app/api/cron/maintenance/route')).GET,
  'contractor-quotes': (await import('@/app/api/cron/contractor-quotes/route')).GET,
  'quote-followups': (await import('@/app/api/cron/quote-followups/route')).GET,
}
const { POST: runNow } = await import('@/app/api/admin/jobs/run/route')
const { JOBS, JOB_NAMES, listJobs, nextScheduledRun, shortestScheduledGap, resetLocalJobGuard } = await import('@/lib/ops/jobs')
const { runHealthChecks } = await import('@/lib/ops/health')
const { startAdminSession } = await import('@/lib/portal/admin/auth')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')

const SECRET = 'test-cron-secret'
const HOUR = 3_600_000
const iso = (msFromNow) => new Date(Date.now() + msFromNow).toISOString()
const call = (name, headers = {}) => routes[name](request(`/api/cron/${name}/`, { headers }))
const asVercel = (name) => call(name, { authorization: `Bearer ${SECRET}` })

/**
 * A world where the cleanup job (maintenance) has real work: two expired Pro sessions. It is the
 * job used to see whether a run happened, because what it does is easy to count.
 */
function world({ secret = SECRET } = {}) {
  if (secret) process.env.CRON_SECRET = secret
  else delete process.env.CRON_SECRET
  resetLocalJobGuard()
  clearAdminCache()
  const db = setup({
    tables: {
      scheduled_jobs: [], outbox: [], leads: [], shopify_sync_state: [], rate_limits: [], error_events: [],
      pro_sessions: [{ id: 's1', expires_at: iso(-1000) }],
      pro_magic_links: [], staff_password_setups: [], admin_access_log: [], admin_role_permissions: [], staff: [],
    },
    functions: { rate_limits_prune: () => 0, outbox_prune: () => 0, error_events_prune: () => 0 },
  })
  return db
}
const job = (db, name) => db.tables.scheduled_jobs.find((r) => r.job === name)
const quietly = async (fn) => {
  const saved = { warn: console.warn, error: console.error }
  console.warn = console.error = () => {}
  try {
    return await fn()
  } finally {
    Object.assign(console, saved)
  }
}

// ─── The schedule itself ───

test('the job list matches vercel.json, and no job’s interval is longer than the gap between its scheduled runs', () => {
  const vercel = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../vercel.json'), 'utf8'))
  const scheduled = {}
  for (const { path: p, schedule } of vercel.crons) {
    const [minute, hour, ...rest] = schedule.split(' ')
    assert.deepEqual(rest, ['*', '*', '*'], `${p}: once a day at a fixed time (any Vercel plan)`)
    ;(scheduled[p] ??= []).push(`${hour.padStart(2, '0')}:${minute.padStart(2, '0')}`)
  }
  assert.deepEqual(Object.keys(scheduled).sort(), JOB_NAMES.map((n) => JOBS[n].path).sort(), 'every cron route is a job, and every job is scheduled')
  for (const name of JOB_NAMES) {
    const def = JOBS[name]
    assert.deepEqual(scheduled[def.path].sort(), [...def.runsAtUtc].sort(), `${name}: vercel.json and the job list agree`)
    // Vercel may start a Hobby job up to an hour late, so the next scheduled call can come an hour
    // sooner than the gap. It must still be let through.
    assert.ok(def.minIntervalSeconds <= shortestScheduledGap(def) - 3600, `${name}: the interval never refuses the schedule`)
    assert.ok(def.minIntervalSeconds >= 5 * 60, `${name}: an open route can't run it more than every few minutes`)
  }
  assert.equal(JOBS.maintenance.minIntervalSeconds, 20 * 3600)
  assert.equal(JOBS['shopify-sync'].minIntervalSeconds, 2 * 3600)
  assert.equal(JOBS.outbox.minIntervalSeconds, 5 * 60)
})

test('the next scheduled run is the next of the job’s daily times', () => {
  const at = new Date('2026-12-02T09:45:00Z')
  assert.equal(nextScheduledRun(JOBS.maintenance, at).toISOString(), '2026-12-03T09:30:00.000Z')
  assert.equal(nextScheduledRun(JOBS.outbox, at).toISOString(), '2026-12-02T12:10:00.000Z')
  assert.equal(nextScheduledRun(JOBS['shopify-sync'], new Date('2026-12-02T21:40:00Z')).toISOString(), '2026-12-03T01:40:00.000Z')
})

// ─── CRON_SECRET set ───

test('secret set: only a call carrying it runs a job, and every run is recorded', async () => {
  const db = world()
  for (const name of JOB_NAMES) {
    assert.equal((await call(name)).status, 401, `${name}: no secret`)
    assert.equal((await call(name, { authorization: 'Bearer nope' })).status, 401, `${name}: wrong secret`)
  }
  assert.equal(db.tables.scheduled_jobs.length, 0, 'nothing ran')
  assert.equal(db.tables.pro_sessions.length, 1)

  const res = await asVercel('maintenance')
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.ran, true)
  assert.equal(body.removed.pro_sessions, 1, 'Vercel’s call gets the report')
  assert.equal(db.tables.pro_sessions.length, 0)
  const row = job(db, 'maintenance')
  assert.equal(row.last_status, 'ok')
  assert.equal(row.last_trigger, 'schedule')
  assert.equal(row.locked_until, null)
  assert.ok(row.last_succeeded_at)
})

test('secret set: Vercel’s call is never held to the interval', async () => {
  const db = world()
  for (let i = 0; i < 3; i++) assert.equal((await (await asVercel('maintenance')).json()).ran, true)
  assert.equal(job(db, 'maintenance').last_status, 'ok')
})

// ─── CRON_SECRET unset: open mode ───

test('open mode: the first call runs the job, and says only that it ran', async () => {
  const db = world({ secret: null })
  const res = await quietly(() => call('maintenance'))
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { ok: true, ran: true }, 'no counts or details to a caller nobody vouched for')
  assert.equal(db.tables.pro_sessions.length, 0, 'the job ran')
  assert.equal(job(db, 'maintenance').last_status, 'ok')
})

test('open mode: inside the interval every other call is a no-op, whatever it sends', async () => {
  const db = world({ secret: null })
  await quietly(() => call('maintenance'))
  db.tables.pro_sessions.push({ id: 's2', expires_at: iso(-1000) })
  for (const headers of [{}, { authorization: 'Bearer guess' }, { authorization: `Bearer ${SECRET}` }]) {
    const res = await call('maintenance', headers)
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { ok: true, ran: false, skipped: 'not due yet' })
  }
  assert.equal(db.tables.pro_sessions.length, 1, 'nothing ran again')

  // Once the interval has passed since the last success, the next call runs it.
  job(db, 'maintenance').last_succeeded_at = iso(-20 * HOUR - 60_000)
  assert.deepEqual(await (await call('maintenance')).json(), { ok: true, ran: true })
  assert.equal(db.tables.pro_sessions.length, 0)
})

test('open mode: each job keeps its own interval', async () => {
  const db = world({ secret: null })
  await quietly(async () => {
    for (const name of JOB_NAMES) assert.equal((await (await call(name)).json()).ran, true, `${name}: first call runs`)
  })
  for (const name of JOB_NAMES) assert.equal((await (await call(name)).json()).ran, false, `${name}: second call doesn't`)
  // The outbox's five minutes have passed; the daily jobs' twenty hours have not.
  // (As if each last succeeded at that time: some of these jobs fail here, with no Shopify or Zoho to talk to.)
  const ranAgo = (ms) => { for (const name of JOB_NAMES) Object.assign(job(db, name), { last_status: 'ok', last_started_at: iso(-ms), last_succeeded_at: iso(-ms) }) }
  ranAgo(10 * 60_000)
  assert.equal((await (await call('outbox')).json()).ran, true)
  for (const name of ['shopify-sync', 'maintenance', 'contractor-quotes', 'quote-followups']) assert.equal((await (await call(name)).json()).ran, false, name)
  ranAgo(2 * HOUR + 60_000)
  assert.equal((await (await call('shopify-sync')).json()).ran, true)
  assert.equal((await (await call('maintenance')).json()).ran, false)
})

test('open mode: a failed run can be tried again after a short wait, not straight away', async () => {
  const db = world({ secret: null })
  db.functions.rate_limits_prune = () => {
    throw new Error('disk full')
  }
  const failed = await quietly(() => call('maintenance'))
  assert.equal(failed.status, 500)
  assert.deepEqual(await failed.json(), { ok: false, ran: true })
  assert.equal(job(db, 'maintenance').last_status, 'failed')
  assert.equal((await (await call('maintenance')).json()).ran, false, 'not again at once')
  job(db, 'maintenance').last_started_at = iso(-16 * 60_000)
  db.functions.rate_limits_prune = () => 0
  assert.equal((await (await call('maintenance')).json()).ran, true, 'a quarter of an hour later it may')
  assert.equal(job(db, 'maintenance').last_status, 'ok')
})

// ─── One run at a time, in both modes ───

test('two calls at once: one runs, the other is told it is already running', async () => {
  for (const secret of [SECRET, null]) {
    const db = world({ secret })
    let release
    const gate = new Promise((r) => (release = r))
    db.functions.rate_limits_prune = async () => {
      await gate
      return 0
    }
    const headers = secret ? { authorization: `Bearer ${SECRET}` } : {}
    const first = quietly(() => call('maintenance', headers))
    await new Promise((r) => setTimeout(r, 20))
    const second = await call('maintenance', headers)
    assert.deepEqual(await second.json(), { ok: true, ran: false, skipped: 'already running' }, secret ? 'secret set' : 'open mode')
    release()
    assert.equal((await (await first).json()).ran, true)
  }
})

test('a run that died does not hold its job for ever: the lock runs out', async () => {
  const db = world()
  db.tables.scheduled_jobs.push({ job: 'maintenance', last_status: 'running', last_started_at: iso(-10 * 60_000), locked_until: iso(-60_000), run_token: 'dead-run' })
  assert.equal((await (await asVercel('maintenance')).json()).ran, true)
  const { jobs } = await listJobs()
  assert.equal(jobs.find((j) => j.name === 'maintenance').lastStatus, 'ok')
})

// ─── Before migration 046 is applied ───

test('before migration 046: with the secret the jobs run as before; open mode keeps the interval per instance', async () => {
  let db = world()
  delete db.functions.scheduled_job_begin
  await quietly(async () => {
    assert.equal((await (await asVercel('maintenance')).json()).ran, true)
    assert.equal((await (await asVercel('maintenance')).json()).ran, true)
  })
  assert.equal(db.tables.scheduled_jobs.length, 0, 'nothing recorded')

  db = world({ secret: null })
  delete db.functions.scheduled_job_begin
  await quietly(async () => {
    assert.equal((await (await call('maintenance')).json()).ran, true)
    assert.equal((await (await call('maintenance')).json()).ran, false, 'held to the interval in memory')
  })
})

test('open mode, when the run record can’t be read: nothing runs on a guess', async () => {
  const db = world({ secret: null })
  db.functions.scheduled_job_begin = () => {
    throw Object.assign(new Error('connection reset'), { code: '08006' })
  }
  const res = await quietly(() => call('maintenance'))
  assert.equal(res.status, 503)
  assert.equal(db.tables.pro_sessions.length, 1)
})

// ─── Run now (developers only) ───

const runJobNow = (name, opts = {}) => post(runNow, '/api/admin/jobs/run/', { job: name }, opts)

test('Run now: a developer runs a job at once, inside its interval, and it is logged', async () => {
  const db = world({ secret: null })
  await quietly(() => call('maintenance'))
  db.tables.pro_sessions.push({ id: 's2', expires_at: iso(-1000) })
  await startAdminSession({ email: 'eric@companyengineers.com', name: 'Eric', role: 'developer', via: 'env' })
  const res = await runJobNow('maintenance')
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.ok, true)
  assert.equal(body.result.removed.pro_sessions, 1)
  const row = job(db, 'maintenance')
  assert.equal(row.last_trigger, 'manual')
  assert.equal(row.last_run_by, 'eric@companyengineers.com')
  assert.deepEqual(db.tables.admin_access_log.map((r) => [r.action, r.target_email]), [['job_run', 'maintenance']])
})

test('Run now: refused to anyone but a developer, from another site, or for a job that doesn’t exist', async () => {
  const db = world()
  // Signed out.
  assert.equal((await runJobNow('maintenance')).status, 401)
  // An Admin (every section but the Support area, where Scheduled jobs lives).
  db.tables.staff.push({ id: 'staff-admin', auth_user_id: 'auth-admin', name: 'Sam', email: 'sam@crazyseal.com', role: 'admin', is_active: true })
  globalThis.__cs.staffUserId = 'auth-admin'
  assert.equal((await runJobNow('maintenance')).status, 403)
  // Even a saved permission that tried to give Admins the section changes nothing.
  db.tables.admin_role_permissions.push({ role: 'admin', section: 'jobs', allowed: true })
  clearAdminCache()
  assert.equal((await runJobNow('maintenance')).status, 403)
  assert.equal(db.tables.pro_sessions.length, 1, 'nothing ran')

  await startAdminSession({ email: 'eric@companyengineers.com', name: 'Eric', role: 'developer', via: 'env' })
  assert.equal((await runJobNow('maintenance', { origin: 'https://evil.example' })).status, 403, 'from another site')
  assert.equal((await runJobNow('maintenance', { origin: 'https://media.crazyseal.com' })).status, 403, 'from a crazyseal.com subdomain')
  assert.equal((await runJobNow('drop-tables')).status, 400)
  assert.equal((await runJobNow({ toString: () => 'maintenance' })).status, 400)
  assert.equal(db.tables.pro_sessions.length, 1, 'still nothing ran')
})

test('Run now: a job that is running is not started twice', async () => {
  const db = world()
  db.tables.scheduled_jobs.push({ job: 'maintenance', last_status: 'running', last_started_at: iso(-60_000), locked_until: iso(5 * 60_000), run_token: 'live-run' })
  await startAdminSession({ email: 'eric@companyengineers.com', name: 'Eric', role: 'developer', via: 'env' })
  const res = await runJobNow('maintenance')
  assert.equal(res.status, 409)
  assert.match((await res.json()).error, /running right now/)
  assert.equal(db.tables.pro_sessions.length, 1)
})

// ─── What staff see ───

test('the job list: last run, result and next time for every job', async () => {
  const db = world()
  await asVercel('maintenance')
  db.tables.scheduled_jobs.push({ job: 'outbox', last_status: 'failed', last_started_at: iso(-HOUR), last_finished_at: iso(-HOUR), last_succeeded_at: iso(-30 * HOUR), last_result: { error: 'Failed' }, last_trigger: 'schedule' })
  const { recorded, jobs } = await listJobs()
  assert.equal(recorded, true)
  assert.deepEqual(jobs.map((j) => j.name), JOB_NAMES)
  const cleanup = jobs.find((j) => j.name === 'maintenance')
  assert.equal(cleanup.lastStatus, 'ok')
  assert.equal(cleanup.lastResult.removed.pro_sessions, 1)
  assert.ok(Date.parse(cleanup.nextScheduledAt) > Date.now())
  assert.equal(jobs.find((j) => j.name === 'outbox').lastStatus, 'failed')
  assert.equal(jobs.find((j) => j.name === 'shopify-sync').lastStatus, null, 'never ran')
})

test('health: open mode is a warning, not a failure, and a failing job is named', async () => {
  let db = world({ secret: null })
  let report = await runHealthChecks()
  assert.equal(report.ok, true, 'not down')
  assert.equal(report.checks.find((c) => c.name === 'settings').level !== 'fail', true, 'CRON_SECRET is not a required setting any more')
  let jobs = report.checks.find((c) => c.name === 'scheduled jobs')
  assert.equal(jobs.level, 'warn')
  assert.match(jobs.detail, /CRON_SECRET not set: jobs running in open mode/)

  db = world()
  report = await runHealthChecks()
  assert.equal(report.checks.find((c) => c.name === 'scheduled jobs').level, 'ok')
  db.tables.scheduled_jobs.push(
    { job: 'outbox', last_status: 'failed', last_started_at: iso(-HOUR), last_succeeded_at: iso(-2 * HOUR) },
    { job: 'maintenance', last_status: 'ok', last_started_at: iso(-60 * HOUR), last_succeeded_at: iso(-60 * HOUR) },
    { job: 'shopify-sync', last_status: 'ok', last_started_at: iso(-HOUR), last_succeeded_at: iso(-HOUR) },
  )
  jobs = (await runHealthChecks()).checks.find((c) => c.name === 'scheduled jobs')
  assert.equal(jobs.level, 'warn')
  assert.match(jobs.detail, /Deliveries: last run failed/)
  assert.match(jobs.detail, /Cleanup: last worked 3 days ago/)
  assert.doesNotMatch(jobs.detail, /Shopify/)
  assert.ok(!JSON.stringify(report).includes(SECRET))
})
