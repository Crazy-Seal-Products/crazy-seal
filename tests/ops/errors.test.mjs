// Error tracking (src/lib/ops/errors.ts, src/instrumentation.ts, /api/errors/): every error is
// logged, counted once per distinct error per day, and optionally sent to Sentry, without ever
// storing a secret or throwing. (Blocker 7 of the 2026-12 review.)
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, post, json } from '../helpers.mjs'

const { reportError, scrub, cleanPath, fingerprint, sentryEndpoint, resetErrorReporting, recentErrors } = await import('@/lib/ops/errors')
const { onRequestError } = await import('@/instrumentation')
const { POST: clientErrors } = await import('@/app/api/errors/route')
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
  const boom = Object.assign(new Error('Cannot read properties of undefined (reading "total")'), { digest: '1234567890' })
  const lines = await quietly(async () => {
    for (let i = 0; i < 3; i++) await onRequestError(boom, { path: '/portal/quotes/abc/?utm_source=x', method: 'GET' }, { routerKind: 'App Router', routePath: '/portal/(app)/quotes/[id]', routeType: 'render' })
  })
  assert.equal(db.tables.error_events.length, 1, 'the same error three times is one row')
  const row = db.tables.error_events[0]
  assert.equal(row.count, 3)
  assert.equal(row.source, 'server')
  assert.equal(row.path, '/portal/quotes/abc/', 'no query string')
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

test('nothing secret is kept: tokens, emails and query strings are removed', async () => {
  const db = world()
  await quietly(() =>
    reportError({
      source: 'server',
      message: 'Lookup failed for dana@example.com at https://crazyseal.com/print/warranty-certificate/abc?t=0123456789abcdef0123456789abcdef',
      stack: 'Error: x\n    at f (/var/task/a.js:1:2)\n    token=supersecretvalue1234',
      path: '/quote/3f9a1c2e5b7d4e8f9a0b1c2d3e4f5a6b7c8d9e0f/?t=secret',
    }),
  )
  const stored = JSON.stringify(db.tables.error_events[0])
  for (const secret of ['dana@example.com', '0123456789abcdef0123456789abcdef', 'supersecretvalue1234', '3f9a1c2e5b7d4e8f9a0b1c2d3e4f5a6b7c8d9e0f', 't=secret']) assert.ok(!stored.includes(secret), `stored report does not contain ${secret}`)
  assert.equal(db.tables.error_events[0].path, '/quote/[token]/')
  assert.equal(scrub('reset?token=abc123&x=1'), 'reset?token=[removed]&x=1')
  assert.equal(cleanPath('/api/quotes/sometoken/checkout/?a=b'), '/api/quotes/[token]/checkout/')
})

test('errors that differ only by a number or an id are the same error', () => {
  const a = fingerprint({ source: 'server', route: '/api/x', message: 'Order 1234 not found' })
  const b = fingerprint({ source: 'server', route: '/api/x', message: 'Order 98765 not found' })
  const c = fingerprint({ source: 'server', route: '/api/y', message: 'Order 1234 not found' })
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
  const lines = await quietly(() => reportError({ source: 'server', message: 'boom' }))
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
  await quietly(() => reportError({ source: 'server', message: 'boom', route: '/api/leads/route (route)', stack: 'Error: boom\n    at POST (/var/task/route.js:10:5)' }))
  assert.equal(sent.length, 1)
  assert.equal(sent[0].url, 'https://o1.ingest.sentry.io/api/42/envelope/')
  const event = JSON.parse(sent[0].body.split('\n')[2])
  assert.equal(event.exception.values[0].value, 'boom')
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
    for (let i = 0; i < 100; i++) await reportError({ source: 'server', message: `boom ${i}`, route: '/x' })
  })
  assert.equal(calls, 40, 'forty reports a minute per instance reach the database')
})

test('the browser error endpoint records what it is sent and always answers 204', async () => {
  const db = world()
  await quietly(async () => {
    const res = await post(clientErrors, '/api/errors/', { message: 'ChunkLoadError: Loading chunk 12 failed', stack: 'x', digest: 'd1', path: '/contact/?gclid=abc' })
    assert.equal(res.status, 204)
    assert.equal((await post(clientErrors, '/api/errors/', 'not json')).status, 204)
    assert.equal((await post(clientErrors, '/api/errors/', { message: { nested: true } })).status, 204)
    for (let i = 0; i < 20; i++) await post(clientErrors, '/api/errors/', { message: `client error ${i} zzz` })
  })
  const mine = db.tables.error_events.filter((r) => r.source === 'client')
  assert.equal(mine[0].path, '/contact/')
  assert.ok(mine.reduce((n, r) => n + r.count, 0) <= 10, 'ten a minute per IP')
})

test('the health check warns when there were errors in the last hour', async () => {
  world()
  await quietly(() => reportError({ source: 'server', message: 'Lead insert failed', route: '/api/leads/route (route)' }))
  const errors = await recentErrors(new Date(Date.now() - 3_600_000).toISOString())
  assert.equal(errors.length, 1)
  const check = (await runHealthChecks()).checks.find((c) => c.name === 'errors')
  assert.equal(check.level, 'warn')
  assert.match(check.detail, /1 different error\(s\) in the last hour/)
  assert.match(check.detail, /Lead insert failed/)
})

test('phone numbers, street addresses and a forged digest never reach the log, the table or Sentry (R13)', async () => {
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
    await reportError({
      source: 'client',
      message: 'Could not save Dana at 1234 Bay Shore Drive, Tampa, phone (813) 555-0199, alt 813.555.0177, card 4111111111111111',
      stack: 'Error: x\n    at f (/var/task/a.js:1:2)\n    +1 813 555 0100',
      digest: 'Dana Lopez 1234 Bay Shore Drive',
      path: '/portal/admin/customers/dana%40example.com/',
      route: 'lookup 813-555-0199',
    })
  } finally {
    console.error = original
    delete process.env.SENTRY_DSN
  }
  const everywhere = [JSON.stringify(db.tables.error_events), logged.join('\n'), sent.join('\n')]
  for (const where of everywhere) {
    for (const personal of ['1234 Bay Shore Drive', '555-0199', '555.0177', '555 0100', '4111111111111111', 'Dana Lopez', 'dana%40example.com', 'dana@example.com']) {
      assert.ok(!where.includes(personal), `${personal} leaked`)
    }
  }
  assert.equal(db.tables.error_events[0].digest, null, 'not a digest: dropped')
  assert.match(db.tables.error_events[0].message, /\[address\].*\[phone\]/)
  // A real digest is kept.
  const { cleanDigest } = await import('@/lib/ops/errors')
  assert.equal(cleanDigest('2381961736'), '2381961736')
  assert.equal(cleanDigest('NEXT_NOT_FOUND'), 'NEXT_NOT_FOUND')
  assert.equal(cleanDigest('a b'), null)
})
