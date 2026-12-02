// Requests that change something must come from the site's own pages (finding N1), emailed links
// always point at the site in production (Should-fix 7), a password change ends other sessions
// (Should-fix 6), and a slow redirect lookup can't stall every page (Should-fix 8).
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, request, post, json } from '../helpers.mjs'

process.env.NEXT_PUBLIC_SITE_URL = 'https://crazyseal.com'
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'publishable'

const { proxy } = await import('@/proxy')
const { sameOrigin, linkOrigin } = await import('@/lib/security/origin')
const { POST: changePassword } = await import('@/app/api/pro/auth/password/route')
const { createSession, getProUserFromToken, requestOrigin } = await import('@/lib/pro/auth')
const { hashPassword, verifyPassword } = await import('@/lib/pro/password')

const api = (method, headers = {}, path = '/api/pro/auth/password/') => proxy(request(path, { method, headers, origin: null, body: method === 'GET' ? undefined : {} }))

test('a state-changing API call from another origin is refused before it reaches any route', async () => {
  setup()
  for (const origin of ['https://media.crazyseal.com', 'https://evil.example', 'null']) {
    const res = await api('POST', { origin })
    assert.equal(res.status, 403, origin)
  }
  for (const method of ['PUT', 'PATCH', 'DELETE']) assert.equal((await api(method, { origin: 'https://media.crazyseal.com' })).status, 403, method)
  assert.equal((await api('POST', { 'sec-fetch-site': 'same-site' })).status, 403, 'a same-site (subdomain) request with no Origin')
  assert.equal((await api('POST', { 'sec-fetch-site': 'cross-site' })).status, 403)
})

test('the site\'s own pages, www, and callers that are not browsers get through', async () => {
  setup()
  const passes = async (headers, path) => assert.notEqual((await api('POST', headers, path)).status, 403, JSON.stringify(headers))
  await passes({ origin: 'https://crazyseal.com' })
  await passes({ origin: 'https://www.crazyseal.com' })
  await passes({ 'sec-fetch-site': 'same-origin' })
  await passes({}, '/api/shopify/webhooks/') // Shopify sends no Origin
  assert.notEqual((await api('GET', { origin: 'https://evil.example' })).status, 403, 'reads are not blocked here')
})

test('sameOrigin compares against the request\'s own host too (previews, localhost)', () => {
  const from = (url, origin) => sameOrigin(new Request(url, { method: 'POST', headers: origin ? { origin } : {} }))
  assert.equal(from('https://crazy-seal-git-x.vercel.app/api/leads/', 'https://crazy-seal-git-x.vercel.app'), true)
  assert.equal(from('http://localhost:3004/api/leads/', 'http://localhost:3004'), true)
  assert.equal(from('http://localhost:3004/api/leads/', 'http://localhost:9999'), false)
  assert.equal(from('https://crazyseal.com/api/leads/', null), true)
})

test('emailed links: the site\'s own address in production, the request\'s elsewhere', () => {
  const before = process.env.VERCEL_ENV
  try {
    process.env.VERCEL_ENV = 'production'
    assert.equal(linkOrigin('https://www.crazyseal.com'), 'https://crazyseal.com')
    assert.equal(linkOrigin('https://crazy-seal.vercel.app'), 'https://crazyseal.com', 'not whatever domain the request named')
    assert.equal(requestOrigin(request('/x', { headers: { host: 'crazy-seal.vercel.app' } })), 'https://crazyseal.com')
    process.env.VERCEL_ENV = 'preview'
    assert.equal(linkOrigin('https://crazy-seal-git-x.vercel.app/'), 'https://crazy-seal-git-x.vercel.app', 'a preview links back to itself')
    delete process.env.VERCEL_ENV
    assert.equal(linkOrigin('http://localhost:3004'), 'http://localhost:3004')
  } finally {
    if (before === undefined) delete process.env.VERCEL_ENV
    else process.env.VERCEL_ENV = before
  }
})

test('changing the password signs out every other session and keeps this browser signed in', async () => {
  const db = setup({ tables: { pro_users: [{ id: 'pro-1', email: 'mike@mikesroofing.com', password_hash: await hashPassword('old-password-123') }], pro_sessions: [] } })
  const mine = await createSession('pro-1')
  const stolen = await createSession('pro-1') // a session on another device
  globalThis.__cs.cookies.set('cs_pro_session', mine)
  const res = await post(changePassword, '/api/pro/auth/password/', { current: 'old-password-123', password: 'new-password-456', confirm: 'new-password-456' })
  assert.equal(res.status, 200)
  assert.equal(await getProUserFromToken(stolen), null, 'the other device is signed out')
  assert.equal(await getProUserFromToken(mine), null, 'the old cookie no longer works either')
  const fresh = /cs_pro_session=([0-9a-f]{64})/.exec(res.headers.get('set-cookie') || '')?.[1]
  assert.ok(fresh, 'this browser gets a new session')
  assert.equal((await getProUserFromToken(fresh)).id, 'pro-1')
  assert.equal(db.tables.pro_sessions.length, 1)
  assert.ok(await verifyPassword('new-password-456', db.tables.pro_users[0].password_hash))
})

test('a wrong current password changes nothing and ends no session', async () => {
  const db = setup({ tables: { pro_users: [{ id: 'pro-1', email: 'mike@mikesroofing.com', password_hash: await hashPassword('old-password-123') }], pro_sessions: [] } })
  const mine = await createSession('pro-1')
  globalThis.__cs.cookies.set('cs_pro_session', mine)
  const res = await post(changePassword, '/api/pro/auth/password/', { current: 'guess', password: 'new-password-456', confirm: 'new-password-456' })
  assert.equal(res.status, 401)
  assert.equal(db.tables.pro_sessions.length, 1)
  assert.ok(await verifyPassword('old-password-123', db.tables.pro_users[0].password_hash))
})

test('the redirect lookup: one request at a time, and a failure is remembered instead of retried on every page', async () => {
  setup()
  let calls = 0
  globalThis.fetch = async (url, init) => {
    calls++
    assert.ok(init.signal, 'the lookup has a timeout')
    throw new Error('Supabase is not answering')
  }
  const page = () => proxy(request('/installation/'))
  const responses = await Promise.all([page(), page(), page()])
  assert.ok(responses.every((r) => r.status === 200), 'the pages still load')
  assert.equal(calls, 1, 'three page loads at once share one lookup')
  await page()
  assert.equal(calls, 1, 'and the failure is cached for a minute')
})
