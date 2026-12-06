// The shared rate limiter (src/lib/security/rate-limit.ts, 038_rate_limits.sql) and the sign-in
// guard built on it: counts live in the database, so they hold across server instances.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, post, request } from '../helpers.mjs'

const { bucketKey, hit, overLimit, ipOverLimit, resetLocalRateLimits } = await import('@/lib/security/rate-limit')
const { recordSignInFailure, signInWaitSeconds, clearSignInFailures } = await import('@/lib/security/sign-in-guard')
const { POST: login } = await import('@/app/api/pro/auth/login/route')
const { hashPassword } = await import('@/lib/pro/password')

test('counts are kept in the database, not in this server', async () => {
  const db = setup()
  resetLocalRateLimits()
  for (let i = 0; i < 3; i++) await hit('form', 'ip:203.0.113.9', 600)
  assert.equal(db.tables.rate_limits.length, 1)
  assert.equal(db.tables.rate_limits[0].hits, 3)
  // "Another instance": nothing in memory, the same database.
  resetLocalRateLimits()
  assert.equal(await hit('form', 'ip:203.0.113.9', 600), 4)
})

test('the stored key never holds the email or IP itself', async () => {
  const db = setup()
  await hit('signin', 'Mike@MikesRoofing.com|203.0.113.9', 60)
  const key = db.tables.rate_limits[0].bucket
  assert.match(key, /^signin:[0-9a-f]{32}$/)
  assert.equal(key, bucketKey('signin', 'mike@mikesroofing.com|203.0.113.9'), 'case and spacing do not make a new bucket')
})

test('overLimit turns true on the hit past the limit, per subject', async () => {
  setup()
  const rule = { max: 2, windowSeconds: 600 }
  assert.equal(await overLimit('f', 'a', rule), false)
  assert.equal(await overLimit('f', 'a', rule), false)
  assert.equal(await overLimit('f', 'a', rule), true)
  assert.equal(await overLimit('f', 'b', rule), false, 'another caller has their own count')
  assert.equal(await ipOverLimit(request('/x', { ip: '198.51.100.7' }), 'f', rule), false)
})

test('when the database function is missing it falls back to counting in memory instead of failing', async () => {
  const db = setup()
  db.functions = {}
  resetLocalRateLimits()
  const logged = []
  const original = console.error
  console.error = (...a) => logged.push(a.join(' '))
  try {
    const rule = { max: 1, windowSeconds: 600 }
    assert.equal(await overLimit('f', 'a', rule), false)
    assert.equal(await overLimit('f', 'a', rule), true, 'still limited on this instance')
  } finally {
    console.error = original
  }
  assert.equal(logged.length, 1, 'logged once, not on every request')
  assert.match(logged[0], /shared counter unavailable/)
})

test('five wrong passwords from one IP make that IP wait; another IP can still sign in', async () => {
  setup()
  const email = 'mike@mikesroofing.com'
  for (let i = 0; i < 5; i++) await recordSignInFailure('pro', email, '203.0.113.9')
  assert.ok((await signInWaitSeconds('pro', email, '203.0.113.9')) > 0)
  assert.equal(await signInWaitSeconds('pro', email, '198.51.100.7'), 0, 'the owner, somewhere else, is not locked out')
  await clearSignInFailures('pro', email, '203.0.113.9')
  assert.equal(await signInWaitSeconds('pro', email, '203.0.113.9'), 0)
})

test('Pro Hub login: the sixth guess is refused before the password is checked, even when it is right', async () => {
  const db = setup({ tables: { pro_users: [{ id: 'pro-1', email: 'mike@mikesroofing.com', password_hash: await hashPassword('the-right-password') }], pro_sessions: [] } })
  const guess = (password, ip) => post(login, '/api/pro/auth/login/', { email: 'mike@mikesroofing.com', password }, { ip })
  for (let i = 0; i < 5; i++) assert.equal((await guess(`wrong-${i}`, '203.0.113.9')).status, 401)
  const blocked = await guess('the-right-password', '203.0.113.9')
  assert.equal(blocked.status, 429)
  assert.ok(Number(blocked.headers.get('retry-after')) > 0)
  assert.equal(db.tables.pro_sessions.length, 0)
  // Mike, at his own desk, is unaffected, and signing in clears his count.
  assert.equal((await guess('the-right-password', '198.51.100.7')).status, 200)
  assert.equal(db.tables.pro_sessions.length, 1)
})

test('twenty guesses sent at once: no more than five reach the password check (review round 1)', async () => {
  const db = setup({ tables: { pro_users: [{ id: 'pro-1', email: 'mike@mikesroofing.com', password_hash: await hashPassword('the-right-password') }], pro_sessions: [] } })
  const guess = (password, ip) => post(login, '/api/pro/auth/login/', { email: 'mike@mikesroofing.com', password }, { ip })
  const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => guess(`wrong-${i}`, '203.0.113.9')))
  const statuses = answers.map((r) => r.status)
  assert.ok(statuses.filter((s) => s === 401).length <= 5, `checked: ${statuses.filter((s) => s === 401).length}`)
  assert.equal(statuses.filter((s) => s === 429).length, 20 - statuses.filter((s) => s === 401).length)
  // The right password from elsewhere still works, and clears the account's count.
  assert.equal((await guess('the-right-password', '198.51.100.7')).status, 200)
  assert.equal(db.tables.pro_sessions.length, 1)
})

test('guesses already over their own limit don\'t use up the account\'s quota: the owner can still sign in from elsewhere (final check, R10)', async () => {
  const db = setup({ tables: { pro_users: [{ id: 'pro-1', email: 'mike@mikesroofing.com', password_hash: await hashPassword('the-right-password') }], pro_sessions: [] } })
  const guess = (password, ip) => post(login, '/api/pro/auth/login/', { email: 'mike@mikesroofing.com', password }, { ip })
  // Sixty guesses from one address: five are checked, the rest refused there.
  for (let i = 0; i < 60; i++) await guess(`wrong-${i}`, '203.0.113.9')
  assert.equal((await guess('the-right-password', '198.51.100.7')).status, 200, 'the account-wide limit (50 an hour) was not reached by refused guesses')
  assert.equal(db.tables.pro_sessions.length, 1)
})
