// Error tracking (src/lib/ops/errors.ts, src/instrumentation.ts): every server error is logged,
// counted once per distinct error per day, and optionally sent to Sentry, without ever throwing.
// What is sent is only the error's class or code, the route and a validated digest: never its
// message, stack or the page's address (Blocker 7; final check, R13).
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, post, json } from '../helpers.mjs'

const { reportError, errorKind, fingerprint, sentryEndpoint, resetErrorReporting, recentErrors } = await import('@/lib/ops/errors')
const { onRequestError } = await import('@/instrumentation')
const { runHealthChecks } = await import('@/lib/ops/health')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')

process.env.NEXT_RUNTIME = 'nodejs'

/** Runs `fn` with console.error captured, and returns what was logged. */
async function quietly(fn) {
  const lines = []
  const original = console.error
  console.error = (...a) => lines.push(a.join(' '))
  try {
    await fn()
  } finally {
    console.error = original
  }
  return lines
}

function world(fetch) {
  resetErrorReporting()
  resetLocalRateLimits()
  delete process.env.SENTRY_DSN
  return setup({ tables: { error_events: [], outbox: [], leads: [], shopify_sync_state: [] }, fetch })
}

test('a server error is logged as one line of JSON and counted, once per distinct error', async () => {
  const db = world()
  const boom = Object.assign(new TypeError('Cannot read properties of undefined (reading "total")'), { digest: '1234567890' })
  const lines = await quietly(async () => {
    for (let i = 0; i < 3; i++) await onRequestError(boom, { path: '/portal/quotes/abc/?utm_source=x', method: 'GET' }, { routerKind: 'App Router', routePath: '/portal/(app)/quotes/[id]', routeType: 'render' })
  })
  assert.equal(db.tables.error_events.length, 1, 'the same error three times is one row')
  const row = db.tables.error_events[0]
  assert.equal(row.count, 3)
  assert.equal(row.source, 'server')
  assert.equal(row.message, 'TypeError', 'the class, not the message')
  assert.equal(row.path, null, 'not the page address')
  assert.equal(row.stack, null)
  assert.equal(row.route, '/portal/(app)/quotes/[id] (render)')
  assert.equal(row.digest, '1234567890')
  assert.equal(JSON.parse(lines[0]).cs_error, 'server')
})

test('redirects and not-found are not errors', async () => {
  const db = world()
  await onRequestError(Object.assign(new Error('NEXT_REDIRECT'), { digest: 'NEXT_REDIRECT;replace;/portal/login/;307;' }), { path: '/portal/', method: 'GET' }, { routerKind: 'App Router', routePath: '/portal', routeType: 'render' })
  await onRequestError(Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_NOT_FOUND' }), { path: '/nope/', method: 'GET' }, { routerKind: 'App Router', routePath: '/[slug]', routeType: 'render' })
  assert.equal(db.tables.error_events.length, 0)
})

test('the class or code of an error is what is kept', () => {
  assert.equal(errorKind(new TypeError('x for dana@example.com')), 'TypeError')
  assert.equal(errorKind(Object.assign(new Error('duplicate key 1234 Bay Shore Drive'), { code: '23505' })), '23505')
  assert.equal(errorKind(Object.assign(new Error('x'), { code: 'PGRST116' })), 'PGRST116')
  assert.equal(errorKind(Object.assign(new Error('x'), { code: 'not a code: Dana Lopez' })), 'Error')
  assert.equal(errorKind('a thrown string with Dana Lopez in it'), 'Error')
  assert.equal(errorKind({ name: 'Ruth Carter' }), 'Error', 'a name that isn\'t a class name is not kept')
  assert.equal(errorKind(Object.assign(new Error('x'), { name: 'ChunkLoadError' })), 'ChunkLoadError')
})

test('the same kind of error on the same route is the same error', () => {
  const a = fingerprint({ source: 'server', route: '/api/x', kind: 'TypeError' })
  const b = fingerprint({ source: 'server', route: '/api/x', kind: 'TypeError' })
  const c = fingerprint({ source: 'server', route: '/api/y', kind: 'TypeError' })
  assert.equal(a, b)
  assert.notEqual(a, c, 'a different route is a different error')
})

test('reporting never throws, even when the database and Sentry are both down', async () => {
  const db = world(async () => {
    throw new Error('network down')
  })
  process.env.SENTRY_DSN = 'https://abc123@o1.ingest.sentry.io/42'
  db.functions.error_event_record = () => {
    throw new Error('relation "error_events" does not exist')
  }
  const lines = await quietly(() => reportError({ source: 'server', kind: 'Error' }))
  assert.ok(lines.some((l) => l.includes('"cs_error":"server"')), 'the error itself is still in the log')
  assert.equal(lines.filter((l) => l.includes('report_failed')).length, 2)
})

test('with SENTRY_DSN set the error is also sent to Sentry, as one envelope', async () => {
  const sent = []
  world(async (url, init) => {
    if (url.includes('sentry.io')) {
      sent.push({ url, body: init.body })
      return json({ id: 'x' })
    }
  })
  process.env.SENTRY_DSN = 'https://abc123@o1.ingest.sentry.io/42'
  await quietly(() => reportError({ source: 'server', kind: 'TypeError', route: '/api/leads/route (route)' }))
  assert.equal(sent.length, 1)
  assert.equal(sent[0].url, 'https://o1.ingest.sentry.io/api/42/envelope/')
  const event = JSON.parse(sent[0].body.split('\n')[2])
  assert.equal(event.exception.values[0].type, 'TypeError')
  assert.equal(event.exception.values[0].value, 'TypeError')
  assert.equal(event.exception.values[0].stacktrace, undefined)
  assert.equal(event.request, undefined)
  assert.equal(event.tags.route, '/api/leads/route (route)')
  assert.equal(sentryEndpoint('not a dsn'), null)
  assert.equal(sentryEndpoint(undefined), null)
})

test('a page failing on every request cannot flood the tracker', async () => {
  const db = world()
  let calls = 0
  const count = db.functions.error_event_record
  db.functions.error_event_record = (...a) => {
    calls++
    return count(...a)
  }
  await quietly(async () => {
    for (let i = 0; i < 100; i++) await reportError({ source: 'server', kind: 'Error', route: `/x${i}` })
  })
  assert.equal(calls, 40, 'forty reports a minute per instance reach the database')
})

test('the health check warns when there were errors in the last hour', async () => {
  world()
  await quietly(() => reportError({ source: 'server', kind: 'PGRST204', route: '/api/leads/route (route)' }))
  const errors = await recentErrors(new Date(Date.now() - 3_600_000).toISOString())
  assert.equal(errors.length, 1)
  const check = (await runHealthChecks()).checks.find((c) => c.name === 'errors')
  assert.equal(check.level, 'warn')
  assert.match(check.detail, /1 different error\(s\) in the last hour/)
  assert.match(check.detail, /PGRST204/)
})

test('no free text reaches the log, the table or Sentry: a customer\'s name, address or phone in an error stays out (final check, R13)', async () => {
  const sent = []
  const logged = []
  const db = world(async (url, init) => {
    if (url.includes('sentry.io')) {
      sent.push(init.body)
      return json({ id: 'x' })
    }
  })
  process.env.SENTRY_DSN = 'https://abc123@o1.ingest.sentry.io/42'
  const original = console.error
  console.error = (...a) => logged.push(a.join(' '))
  try {
    const boom = Object.assign(new Error('Could not save Dana Lopez at 12 Maple, Tampa (813) 555-0199'), { digest: 'Dana Lopez 12 Maple' })
    boom.stack = `Error: ${boom.message}\n    at save (/var/task/a.js:1:2)`
    await onRequestError(boom, { path: '/portal/admin/customers/dana%40example.com/', method: 'POST' }, { routerKind: 'App Router', routePath: '/portal/admin/customers/[email]', routeType: 'render' })
  } finally {
    console.error = original
    delete process.env.SENTRY_DSN
  }
  const everywhere = [JSON.stringify(db.tables.error_events), logged.join('\n'), sent.join('\n')]
  for (const where of everywhere) {
    for (const personal of ['Dana', 'Lopez', '12 Maple', 'Tampa', '555-0199', 'dana%40example.com', 'dana@example.com']) assert.ok(!where.includes(personal), `${personal} leaked`)
  }
  const row = db.tables.error_events[0]
  assert.deepEqual([row.message, row.digest, row.path, row.stack, row.route], ['Error', null, null, null, '/portal/admin/customers/[email] (render)'])
  // A real digest is kept.
  const { cleanDigest } = await import('@/lib/ops/errors')
  assert.equal(cleanDigest('2381961736'), '2381961736')
  assert.equal(cleanDigest('a b'), null)
  assert.equal(cleanDigest('Dana Lopez'), null)
})
