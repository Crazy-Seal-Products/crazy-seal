// A Pro Hub sign-in renews when it's used (src/lib/pro/auth.ts, renewSession): it ends 30 days after
// it was last used, at most once a day writes the new end (and the account's last_login_at, which
// the admin's Active / Idle reads), and never lasts more than a year from signing in. A session that
// has ended (expired, signed out, or the password changed) stays ended.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup } from '../helpers.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'

const { createSession, getProUserFromToken, sessionRenewal, applySessionCookie } = await import('@/lib/pro/auth')
const { SESSION_DAYS, SESSION_MAX_DAYS } = await import('@/lib/pro/config')
const { NextResponse } = await import('next/server')

const DAY = 24 * 60 * 60 * 1000
const iso = (ms) => new Date(ms).toISOString()
const near = (a, b, what) => assert.ok(Math.abs(Date.parse(a) - b) < 60_000, `${what}: ${a} is not ${iso(b)}`)

const mike = () => setup({ tables: { pro_users: [{ id: 'pro-1', email: 'mike@mikesroofing.com', credential_version: 1 }], pro_sessions: [] } })
const rowOf = (db) => db.tables.pro_sessions[0]
const renewals = (db) => db.log.filter((l) => l.table === 'pro_sessions' && l.op === 'update').length

test('the rule: 30 days from the last use, written at most once a day, never past a year from signing in', () => {
  const now = Date.parse('2026-12-09T12:00:00Z')
  assert.equal(SESSION_DAYS, 30)
  assert.equal(SESSION_MAX_DAYS, 365)
  assert.equal(sessionRenewal({ expires_at: iso(now + 10 * DAY), created_at: iso(now - 20 * DAY) }, now), iso(now + 30 * DAY))
  assert.equal(sessionRenewal({ expires_at: iso(now + 29.5 * DAY), created_at: iso(now - 1 * DAY) }, now), null, 'renewed within the last day: no write')
  assert.equal(sessionRenewal({ expires_at: iso(now - 1000), created_at: iso(now - 31 * DAY) }, now), null, 'ended: stays ended')
  assert.equal(sessionRenewal({ expires_at: iso(now + 5 * DAY), created_at: iso(now - 350 * DAY) }, now), iso(now + 15 * DAY), 'a year after signing in at the latest')
  assert.equal(sessionRenewal({ expires_at: iso(now + 0.5 * DAY), created_at: iso(now - 364.5 * DAY) }, now), null, 'at its limit: nothing to add')
  assert.equal(sessionRenewal({ expires_at: 'not a date', created_at: null }, now), null)
  assert.equal(sessionRenewal({ expires_at: iso(now + 2 * DAY) }, now), iso(now + 30 * DAY), 'no created_at (a row from before its default): 30 days')
})

test('using a session pushes its end to 30 days from now, and a second use the same day writes nothing', async () => {
  const db = mike()
  const token = await createSession('pro-1', { version: 1 })
  rowOf(db).expires_at = iso(Date.now() + 5 * DAY)
  rowOf(db).created_at = iso(Date.now() - 25 * DAY)
  assert.equal((await getProUserFromToken(token)).id, 'pro-1')
  near(rowOf(db).expires_at, Date.now() + 30 * DAY, 'renewed')
  const writes = renewals(db)
  assert.equal(writes, 1)
  assert.equal((await getProUserFromToken(token)).id, 'pro-1')
  assert.equal(renewals(db), writes, 'no second write within the day')
})

test("a renewal stamps the account's last_login_at, so the admin doesn't show a daily user as idle", async () => {
  const db = mike()
  const signedIn = iso(Date.now() - 40 * DAY)
  db.tables.pro_users[0].last_login_at = signedIn
  const token = await createSession('pro-1', { version: 1 })
  rowOf(db).expires_at = iso(Date.now() + 10 * DAY)
  rowOf(db).created_at = signedIn
  await getProUserFromToken(token)
  near(db.tables.pro_users[0].last_login_at, Date.now(), 'last use recorded')
  // Within the day: no renewal, so no stamp either.
  const stamped = iso(Date.now() - 3 * 60 * 60 * 1000)
  db.tables.pro_users[0].last_login_at = stamped
  await getProUserFromToken(token)
  assert.equal(db.tables.pro_users[0].last_login_at, stamped)
})

test('a refused session stamps nothing', async () => {
  const db = mike()
  const before = iso(Date.now() - 40 * DAY)
  db.tables.pro_users[0].last_login_at = before
  const token = await createSession('pro-1', { version: 1 })
  rowOf(db).expires_at = iso(Date.now() + 3 * DAY)
  db.tables.pro_users[0].credential_version = 2
  assert.equal(await getProUserFromToken(token), null)
  assert.equal(db.tables.pro_users[0].last_login_at, before)
})

test('a session that has ended is refused and not brought back', async () => {
  const db = mike()
  const token = await createSession('pro-1', { version: 1 })
  const ended = iso(Date.now() - 1000)
  rowOf(db).expires_at = ended
  assert.equal(await getProUserFromToken(token), null)
  assert.equal(rowOf(db).expires_at, ended)
  assert.equal(renewals(db), 0)
})

test('a session made before the password changed is refused and not renewed', async () => {
  const db = mike()
  const token = await createSession('pro-1', { version: 1 })
  const before = iso(Date.now() + 3 * DAY)
  rowOf(db).expires_at = before
  db.tables.pro_users[0].credential_version = 2
  assert.equal(await getProUserFromToken(token), null)
  assert.equal(rowOf(db).expires_at, before)
  assert.equal(renewals(db), 0)
})

test('a year after signing in, renewing stops: it ends then however much it is used', async () => {
  const db = mike()
  const token = await createSession('pro-1', { version: 1 })
  const made = Date.now() - 360 * DAY
  rowOf(db).created_at = iso(made)
  rowOf(db).expires_at = iso(Date.now() + 2 * DAY)
  assert.equal((await getProUserFromToken(token)).id, 'pro-1')
  near(rowOf(db).expires_at, made + 365 * DAY, 'capped at a year from signing in')
  rowOf(db).expires_at = iso(Date.now() - 1000)
  assert.equal(await getProUserFromToken(token), null, 'past the year it is refused')
})

test('the session cookie lasts as long as a sign-in can (a year), so renewing keeps it working', () => {
  const res = applySessionCookie(NextResponse.json({ ok: true }), 'a'.repeat(64))
  const cookie = res.headers.get('set-cookie') || ''
  assert.match(cookie, /cs_pro_session=a{64}/)
  assert.match(cookie, new RegExp(`Max-Age=${365 * 24 * 60 * 60}`))
  assert.match(cookie, /HttpOnly/i)
  assert.match(cookie, /SameSite=lax/i)
})
