// Cron routes only run for Vercel Cron and fail closed; the outbox cron drains the queue; the
// daily cleanup removes what has expired; the health check reports what is wrong in plain words.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, request } from '../helpers.mjs'

const { GET: outboxCron } = await import('@/app/api/cron/outbox/route')
const { GET: maintenanceCron } = await import('@/app/api/cron/maintenance/route')
const { GET: followupsCron } = await import('@/app/api/cron/quote-followups/route')
const { GET: shopifyCron } = await import('@/app/api/cron/shopify-sync/route')
const { GET: opsHealth } = await import('@/app/api/ops/health/route')
const { GET: publicHealth } = await import('@/app/api/health/route')
const { queue } = await import('@/lib/outbox')
const { runHealthChecks } = await import('@/lib/ops/health')

const SECRET = 'test-cron-secret'
const asCron = (path) => request(path, { headers: { authorization: `Bearer ${SECRET}` } })
const iso = (msFromNow) => new Date(Date.now() + msFromNow).toISOString()

function world(tables = {}) {
  process.env.CRON_SECRET = SECRET
  return setup({ tables: { outbox: [], leads: [], shopify_sync_state: [], rate_limits: [], pro_sessions: [], pro_magic_links: [], staff_password_setups: [], ...tables }, unique: { outbox: [['dedupe_key']] } })
}

test('every cron route refuses a call without the secret, and all calls when the secret is unset', async () => {
  world()
  const routes = { outbox: outboxCron, maintenance: maintenanceCron, 'quote-followups': followupsCron, 'shopify-sync': shopifyCron }
  for (const [name, route] of Object.entries(routes)) {
    assert.equal((await route(request(`/api/cron/${name}/`))).status, 401, `${name}: no secret`)
    assert.equal((await route(request(`/api/cron/${name}/`, { headers: { authorization: 'Bearer nope' } }))).status, 401, `${name}: wrong secret`)
  }
  delete process.env.CRON_SECRET
  const logged = []
  const original = console.error
  console.error = (...a) => logged.push(a.join(' '))
  try {
    for (const [name, route] of Object.entries(routes)) {
      const res = await route(asCron(`/api/cron/${name}/`))
      assert.equal(res.status, 503, `${name}: unset secret refuses even the right header`)
    }
  } finally {
    console.error = original
    process.env.CRON_SECRET = SECRET
  }
  assert.equal(logged.length, 4)
  assert.match(logged[0], /CRON_SECRET is not set/)
})

test('the outbox cron delivers what is due and leaves what is not', async () => {
  const db = world()
  await queue([
    { kind: 'email', topic: 'lead.notification', dedupeKey: 'a', payload: { to: 'info@crazyseal.com', subject: 'A', html: 'a' } },
    { kind: 'email', topic: 'lead.auto_reply', dedupeKey: 'b', payload: { to: 'dana@example.com', subject: 'B', html: 'b' } },
    { kind: 'email', topic: 'lead.auto_reply', dedupeKey: 'c', payload: { to: 'a@x.com, b@y.com', subject: 'C', html: 'c' } },
  ])
  db.tables.outbox[1].next_attempt_at = iso(3_600_000) // waiting out a retry delay
  const res = await outboxCron(asCron('/api/cron/outbox/'))
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { ok: true, sent: 1, retrying: 0, dead: 1 })
  assert.deepEqual(globalThis.__cs.mail.map((m) => m.subject), ['A'])
  const byKey = Object.fromEntries(db.tables.outbox.map((r) => [r.dedupe_key, r.status]))
  assert.deepEqual(byKey, { a: 'sent', b: 'pending', c: 'dead' }, 'a recipient that is a list can never be delivered, so it is not retried')
})

test('a delivery cut off mid-send is picked up again once its lock runs out', async () => {
  const db = world()
  await queue([{ kind: 'email', topic: 'lead.notification', dedupeKey: 'a', payload: { to: 'info@crazyseal.com', subject: 'A', html: 'a' } }])
  Object.assign(db.tables.outbox[0], { status: 'sending', attempts: 1, locked_until: iso(120_000) })
  assert.deepEqual(await (await outboxCron(asCron('/api/cron/outbox/'))).json(), { ok: true, sent: 0, retrying: 0, dead: 0 }, 'still locked by the request that claimed it')
  db.tables.outbox[0].locked_until = iso(-1000)
  assert.deepEqual(await (await outboxCron(asCron('/api/cron/outbox/'))).json(), { ok: true, sent: 1, retrying: 0, dead: 0 })
})

test('a job that keeps failing waits longer each time and is marked dead at the last attempt', async () => {
  const db = world()
  globalThis.__cs.mailFails = 'ETIMEDOUT'
  await queue([{ kind: 'email', topic: 'lead.notification', dedupeKey: 'a', maxAttempts: 3, payload: { to: 'info@crazyseal.com', subject: 'A', html: 'a' } }])
  const waits = []
  for (let i = 0; i < 3; i++) {
    const before = Date.now()
    await outboxCron(asCron('/api/cron/outbox/'))
    waits.push(Math.round((new Date(db.tables.outbox[0].next_attempt_at).getTime() - before) / 60_000))
    db.tables.outbox[0].next_attempt_at = iso(-1000)
  }
  assert.deepEqual(waits, [1, 5, 15])
  assert.equal(db.tables.outbox[0].status, 'dead')
  assert.equal(db.tables.outbox[0].attempts, 3)
})

test('the daily cleanup removes expired sessions and links, and reports a step that fails', async () => {
  const db = world({
    pro_sessions: [{ id: 's1', expires_at: iso(-1000) }, { id: 's2', expires_at: iso(86_400_000) }],
    pro_magic_links: [{ id: 'm1', expires_at: iso(-10 * 86_400_000) }, { id: 'm2', expires_at: iso(-3_600_000) }],
    staff_password_setups: [{ id: 'p1', expires_at: iso(-30 * 86_400_000) }],
  })
  db.functions.rate_limits_prune = () => 4
  db.functions.outbox_prune = () => {
    throw new Error('function outbox_prune() does not exist')
  }
  const res = await maintenanceCron(asCron('/api/cron/maintenance/'))
  const body = await res.json()
  assert.equal(res.status, 500, 'a failed step makes the cron show as failed')
  assert.equal(body.removed.rate_limits, 4)
  assert.match(body.removed.outbox_sent, /^failed: /)
  assert.deepEqual(db.tables.pro_sessions.map((r) => r.id), ['s2'])
  assert.deepEqual(db.tables.pro_magic_links.map((r) => r.id), ['m2'], 'links are kept for a week after they expire')
  assert.equal(db.tables.staff_password_setups.length, 0)
})

test('before the new migrations are applied, the cleanup skips their steps and is not a failure', async () => {
  // No rate_limits_prune, outbox_prune or error_events_prune in the database yet.
  const db = world({ pro_sessions: [{ id: 's1', expires_at: iso(-1000) }], pro_magic_links: [], staff_password_setups: [] })
  const res = await maintenanceCron(asCron('/api/cron/maintenance/'))
  const body = await res.json()
  assert.equal(res.status, 200)
  assert.equal(body.ok, true)
  for (const [step, migration] of [['rate_limits', '038'], ['outbox_sent', '039'], ['error_events', '041']]) {
    assert.equal(body.removed[step], `skipped: migration ${migration} is not applied yet`)
  }
  assert.equal(body.removed.pro_sessions, 1, 'what can be cleaned still is')
  assert.equal(db.tables.pro_sessions.length, 0)
})

test('health: all good', async () => {
  for (const name of ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'TURNSTILE_SECRET_KEY', 'GMAIL_CLIENT_ID', 'GMAIL_CLIENT_SECRET', 'GMAIL_REFRESH_TOKEN', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY']) process.env[name] ||= 'set'
  world({ shopify_sync_state: [{ resource: 'orders_refresh', updated_at: iso(-600_000) }, { resource: 'webhooks', updated_at: iso(-3_600_000) }] })
  const report = await runHealthChecks()
  assert.equal(report.ok, true)
  assert.ok(['ok', 'degraded'].includes(report.status))
  assert.equal(report.checks.find((c) => c.name === 'database').level, 'ok')
  assert.equal(report.checks.find((c) => c.name === 'deliveries').level, 'ok')
  assert.equal(report.checks.find((c) => c.name === 'shopify copy').level, 'ok')
  assert.equal(report.checks.find((c) => c.name === 'zoho').level, 'ok')
})

test('health: failed deliveries, a stale Shopify copy, silent webhooks and leads missing from Zoho are warnings', async () => {
  const db = world({
    shopify_sync_state: [{ resource: 'orders_refresh', updated_at: iso(-3 * 86_400_000) }],
    leads: [
      { id: 'l1', zoho_lead_id: null, contractor_id: null, created_at: iso(-2 * 86_400_000) },
      { id: 'l2', zoho_lead_id: null, contractor_id: 'c-1', created_at: iso(-2 * 86_400_000) }, // a contractor-page request: not sent to Zoho
      { id: 'l3', zoho_lead_id: null, contractor_id: null, created_at: iso(-60_000) }, // too new to judge
    ],
  })
  db.tables.outbox.push({ id: 'o1', status: 'dead', created_at: iso(-86_400_000) }, { id: 'o2', status: 'pending', created_at: iso(-3 * 86_400_000) })
  const report = await runHealthChecks()
  const check = (name) => report.checks.find((c) => c.name === name)
  assert.equal(report.status, 'degraded')
  assert.equal(report.ok, true, 'warnings do not page anyone')
  assert.match(check('deliveries').detail, /1 gave up/)
  assert.match(check('deliveries').detail, /may not be running/)
  assert.match(check('shopify copy').detail, /last refreshed 3 days ago/)
  assert.match(check('shopify copy').detail, /no Shopify webhook has been received/)
  assert.match(check('zoho').detail, /^1 lead\(s\)/)
})

test('health: a missing required setting or a dead database is a failure, and names no secret values', async () => {
  world()
  const saved = process.env.TURNSTILE_SECRET_KEY
  delete process.env.TURNSTILE_SECRET_KEY
  try {
    const report = await runHealthChecks()
    assert.equal(report.status, 'down')
    assert.match(report.checks.find((c) => c.name === 'settings').detail, /TURNSTILE_SECRET_KEY/)
    assert.ok(!JSON.stringify(report).includes(SECRET), 'the report never contains a secret value')
  } finally {
    process.env.TURNSTILE_SECRET_KEY = saved ?? 'set'
  }
  const db = world()
  db.hooks.before.push(() => {
    throw new Error('connection refused')
  })
  const down = await runHealthChecks()
  assert.equal(down.status, 'down')
  assert.equal(down.checks.length, 2, 'with the database down the dependent checks are skipped')
})

test('the detailed check needs CE_OPS_SECRET; the public one says only ok or not', async () => {
  world({ shopify_sync_state: [{ resource: 'orders_refresh', updated_at: iso(-600_000) }] })
  process.env.CE_OPS_SECRET = 'ops-secret'
  assert.equal((await opsHealth(request('/api/ops/health/'))).status, 401)
  const res = await opsHealth(request('/api/ops/health/', { headers: { authorization: 'Bearer ops-secret' } }))
  assert.equal(res.status, 200)
  assert.ok(Array.isArray((await res.json()).checks))
  const pub = await publicHealth()
  assert.equal(pub.status, 200)
  assert.deepEqual(await pub.json(), { ok: true })
})
