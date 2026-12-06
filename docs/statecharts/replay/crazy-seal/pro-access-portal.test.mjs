// Replays the Pro Hub access model's new paths (docs/statecharts/pro-access, 2026-12-05) against
// Crazy Seal's real code on the uncommitted working tree of chore/nextjs-security-patch: the
// sign-up, Forgot password, reset, login and password routes, the contractor invite link, and
// getViewerState (every /portal page), which makes an account the owner of the contractor whose
// email it has. A fake database and fake Gmail; one browser's cookies.
// Each path broke a rule before the fix of 2026-12-05 and now asserts the rule. Since that fix an
// emailed link points at the live site in production whatever host the request names (the
// fixed-any-host paths run with NODE_ENV=production), a reset or a new password cancels the
// account's other links and sessions, and only an account that has opened a link sent to its email
// is linked to the contractor with that email.
// Run with: node --import ./register-portal.mjs --test pro-access-portal.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createFakeDb } from '../fake-supabase.mjs'
import { fakeFunctions } from '../../../../tests/helpers.mjs'

delete process.env.SUPABASE_SECRET_KEY // no View as cookie can count here

const { POST: signup } = await import('@/app/api/pro/auth/signup/route')
const { POST: forgot } = await import('@/app/api/pro/auth/forgot/route')
const { POST: reset } = await import('@/app/api/pro/auth/reset/route')
const { POST: login } = await import('@/app/api/pro/auth/login/route')
const { GET: callback } = await import('@/app/api/pro/auth/callback/route')
const { POST: setAccountPassword } = await import('@/app/api/pro/auth/password/route')
const { getViewerState } = await import('@/lib/contractor/viewer')
const { inviteUrl, requestSiteOrigin } = await import('@/lib/contractor/invite')
const { createMagicLink } = await import('@/lib/pro/auth')
const { hashPassword } = await import('@/lib/pro/password')

const EMAIL = 'office@kirkroofing.com' // a pro's email, which is also Kirk Roofing's email on record
const KIRK = 'c0000000-0000-4000-8000-00000000000a'
const STRANGERS_PASSWORD = 'not-the-owners-password'
const hash = (token) => createHash('sha256').update(token).digest('hex')

function setup({ account = null } = {}) {
  const db = createFakeDb({
    tables: {
      pro_users: account ? [account] : [],
      pro_sessions: [],
      pro_magic_links: [],
      contractors: [
        { id: KIRK, slug: 'kirk-roofing', company: 'Kirk Roofing', first_name: 'Dale', goes_by: null, last_name: 'Kirk', email: EMAIL, phone: null, is_listed: true, import_key: 'rv:office@kirkroofing.com:tx', rep_id: null, shopify_customer_ids: ['gid://shopify/Customer/7'], unlinked_customer_ids: [], created_at: '2026-11-10' },
      ],
      contractor_members: [],
      contractor_activity: [],
      shopify_customers: [],
    },
    unique: { pro_users: [['email']], pro_sessions: [['token_hash']], pro_magic_links: [['token_hash']], contractor_members: [['pro_user_id']] },
    // The password functions of 047_credential_fencing.sql with 055's provenance (tests/helpers.mjs).
    functions: fakeFunctions(),
  })
  globalThis.__cs = { db, mail: [] }
  globalThis.__vs = { jar: new Map(), staffUserId: null, headers: new Headers() }
  return db
}

// A request as Next.js hands it to a route: its URL (and nextUrl) carry the host it was sent to.
const request = (origin, path, body) => {
  const url = `${origin}${path}`
  return Object.assign(new Request(url, { method: 'POST', body: JSON.stringify(body) }), { nextUrl: new URL(url) })
}
const SITE = 'https://crazyseal.com'
const STRANGERS = 'https://crazyseal.example-strangers.net'
const tokenIn = (mail) => new URL(mail.url).searchParams.get('token')
// The browser the cookie jar stands for signs in with this session (a cookie the server set).
const useSession = (token) => globalThis.__vs.jar.set('cs_pro_session', token)
const sessionFrom = (res) => /cs_pro_session=([0-9a-f]{64})/.exec(res.headers.get('set-cookie') || '')?.[1]

test("OnlyTheOwnerGetsTheCompany holds (fixed-after-takeover): an account taken over before the fix doesn't become the contractor's owner; the real owner does after a reset", async () => {
  // As the old sign-up left some accounts: the stranger's password and one of their sessions, and
  // no link ever opened from the inbox.
  const db = setup({ account: { id: 'pro-9', email: EMAIL, display_name: null, business_name: null, phone: null, shopify_customer_id: null, status_override: null, password_hash: await hashPassword(STRANGERS_PASSWORD), created_at: '2026-11-01' } })
  db.tables.pro_sessions.push({ id: 's-1', pro_user_id: 'pro-9', token_hash: hash('strangers-session'), expires_at: '2099-01-01' })
  useSession('strangers-session')
  // 1. The stranger loads a portal page: their own company, not Kirk Roofing's.
  const state = await getViewerState()
  assert.notEqual(state.viewer?.contractor.id, KIRK)
  assert.equal(db.tables.contractor_members.some((m) => m.contractor_id === KIRK), false)
  // The owner uses Forgot password and sets a password from the inbox: the stranger is signed out,
  // and the owner's next page makes them Kirk Roofing's owner.
  assert.equal((await forgot(request(SITE, '/api/pro/auth/forgot/', { email: EMAIL }))).status, 200)
  const res = await reset(request(SITE, '/api/pro/auth/reset/', { token: tokenIn(globalThis.__cs.mail.at(-1)), password: 'owners-own-password', confirm: 'owners-own-password' }))
  assert.equal(res.status, 200)
  assert.equal(db.tables.pro_sessions.some((x) => x.token_hash === hash('strangers-session')), false, "the stranger's session is gone")
  useSession(sessionFrom(res))
  assert.equal((await getViewerState()).viewer.contractor.id, KIRK)
})

test('holds (fixed): Forgot password on the contractor\'s email makes an invited owner, and only the inbox gets the link', async () => {
  const db = setup()
  assert.equal((await forgot(request(SITE, '/api/pro/auth/forgot/', { email: EMAIL }))).status, 200)
  assert.deepEqual(db.tables.contractor_members.map((m) => [m.contractor_id, m.role, m.status]), [[KIRK, 'owner', 'invited']])
  const mail = globalThis.__cs.mail.at(-1)
  assert.deepEqual([mail.kind, mail.to], ['reset', EMAIL])
  // Whoever reads the inbox sets the password and lands in the portal as Kirk Roofing's owner.
  const res = await reset(request(SITE, '/api/pro/auth/reset/', { token: tokenIn(mail), password: 'owners-own-password', confirm: 'owners-own-password' }))
  assert.equal(res.status, 200)
  useSession(sessionFrom(res))
  const state = await getViewerState()
  assert.equal(state.viewer.contractor.id, KIRK)
  assert.equal(db.tables.contractor_members[0].status, 'active')
})

// Runs fn as production does (linkOrigin in src/lib/security/origin.ts reads VERCEL_ENV when it
// builds each link).
async function inProduction(fn) {
  const was = { node: process.env.NODE_ENV, vercel: process.env.VERCEL_ENV }
  process.env.NODE_ENV = 'production'
  process.env.VERCEL_ENV = 'production'
  try {
    return await fn()
  } finally {
    process.env.NODE_ENV = was.node
    if (was.vercel === undefined) delete process.env.VERCEL_ENV
    else process.env.VERCEL_ENV = was.vercel
  }
}

test('fixed-any-host holds: in production an emailed link points at the live site whatever host the request names (sign-up, Forgot password, invites)', async () => {
  setup()
  await inProduction(async () => {
    await signup(request(STRANGERS, '/api/pro/auth/signup/', { email: EMAIL, password: 'whatever-123', confirm: 'whatever-123' }))
    assert.ok(globalThis.__cs.mail.at(-1).url.startsWith(`${SITE}/pro/reset/?token=`), 'the sign-up link')
    globalThis.__cs.db.tables.pro_users[0].last_magic_link_at = null // past the one-a-minute limit
    await forgot(request(STRANGERS, '/api/pro/auth/forgot/', { email: EMAIL }))
    assert.ok(globalThis.__cs.mail.at(-1).url.startsWith(`${SITE}/pro/reset/?token=`), 'the Forgot password link')
    globalThis.__vs.headers = new Headers({ host: 'crazyseal.example-strangers.net' })
    assert.equal(inviteUrl(await requestSiteOrigin(), 'tok'), `${SITE}/pro/reset/?token=tok&welcome=1&next=/portal/`, 'invites')
  })
  // In development a link still opens on the machine it was asked from (localhost).
  globalThis.__cs.db.tables.pro_users[0].last_magic_link_at = null
  await forgot(request('http://localhost:3004', '/api/pro/auth/forgot/', { email: EMAIL }))
  assert.ok(globalThis.__cs.mail.at(-1).url.startsWith('http://localhost:3004/pro/reset/?token='))
})

test('OnlyTheOwnerGetsIn, OwnerKeepsTheAccount and OnlyTheOwnerGetsTheCompany hold (fixed-any-host): a sign-up naming the stranger\'s host emails the owner a link to the live site', async () => {
  const db = setup()
  // 1. The stranger submits sign-up with the owner's email, from a request naming their host.
  await inProduction(() => signup(request(STRANGERS, '/api/pro/auth/signup/', { email: EMAIL, password: 'whatever-123', confirm: 'whatever-123' })))
  // 2. The owner's click goes to the live site, so the token never reaches the stranger.
  const mail = globalThis.__cs.mail.at(-1)
  assert.equal(new URL(mail.url).origin, SITE)
  assert.equal(mail.to, EMAIL)
  // The owner sets the password and becomes Kirk Roofing's owner; the stranger can't sign in.
  const res = await reset(request(SITE, '/api/pro/auth/reset/', { token: tokenIn(mail), password: 'owners-own-password', confirm: 'owners-own-password' }))
  assert.equal(res.status, 200)
  assert.notEqual((await login(request(SITE, '/api/pro/auth/login/', { email: EMAIL, password: 'whatever-123' }))).status, 200)
  useSession(sessionFrom(res))
  assert.equal((await getViewerState()).viewer.contractor.id, KIRK)
  assert.equal(db.tables.contractor_members[0].role, 'owner')
})

test("AResetLocksOthersOut holds: a reset cancels the account's other links still waiting in the inbox", async () => {
  const db = setup()
  // 1. The owner signs up (a link). 2. A second sign-up for the same email a minute later (another link).
  await signup(request(SITE, '/api/pro/auth/signup/', { email: EMAIL, password: 'x-123456789', confirm: 'x-123456789' }))
  const ownersLink = tokenIn(globalThis.__cs.mail.at(-1))
  db.tables.pro_users[0].last_magic_link_at = null // a minute later
  await signup(request(SITE, '/api/pro/auth/signup/', { email: EMAIL, password: 'x-123456789', confirm: 'x-123456789' }))
  const otherLink = tokenIn(globalThis.__cs.mail.at(-1))
  // 4-6. The owner sets the password from the first link.
  assert.equal((await reset(request(SITE, '/api/pro/auth/reset/', { token: ownersLink, password: 'owners-own-password', confirm: 'owners-own-password' }))).status, 200)
  assert.equal(db.tables.pro_sessions.length, 1, "the owner's new session")
  // 7. The other link no longer signs anyone in.
  const url = `${SITE}/api/pro/auth/callback/?token=${otherLink}`
  const res = await callback(Object.assign(new Request(url), { nextUrl: new URL(url) }))
  assert.doesNotMatch(res.headers.get('set-cookie') || '', /cs_pro_session=[0-9a-f]/)
  assert.equal(db.tables.pro_sessions.length, 1)
})

test('holds: a new password on the Account page signs the account out everywhere else and cancels its open links', async () => {
  const db = setup({ account: { id: 'pro-9', email: EMAIL, display_name: null, business_name: null, phone: null, shopify_customer_id: null, status_override: null, password_hash: null, created_at: '2026-11-01' } })
  db.tables.pro_sessions.push(
    { id: 's-1', pro_user_id: 'pro-9', token_hash: hash('this-browser'), expires_at: '2099-01-01' },
    { id: 's-2', pro_user_id: 'pro-9', token_hash: hash('another-browser'), expires_at: '2099-01-01' },
  )
  const waiting = await createMagicLink(EMAIL)
  useSession('this-browser')
  const res = await setAccountPassword(request(SITE, '/api/pro/auth/password/', { password: 'a-new-password', confirm: 'a-new-password' }))
  assert.equal(res.status, 200)
  assert.ok(db.tables.pro_users[0].password_hash, 'the password is set')
  // Every earlier session ends (047: in one step with the password), and this browser is signed back
  // in with a new one.
  assert.equal(db.tables.pro_sessions.some((x) => x.id === 's-1' || x.id === 's-2'), false, 'both earlier sessions end')
  const fresh = /cs_pro_session=([0-9a-f]+)/.exec(res.headers.get('set-cookie') || '')?.[1]
  assert.ok(fresh, 'this browser gets a new session')
  assert.deepEqual(db.tables.pro_sessions.map((x) => x.token_hash), [hash(fresh)], 'and it is the only one')
  const url = `${SITE}/api/pro/auth/callback/?token=${waiting.token}`
  const cb = await callback(Object.assign(new Request(url), { nextUrl: new URL(url) }))
  assert.doesNotMatch(cb.headers.get('set-cookie') || '', /cs_pro_session=[0-9a-f]/, 'the waiting link no longer signs in')
})

test('holds: an address gets at most one link a minute (createMagicLink), whoever asks', async () => {
  setup()
  const first = await createMagicLink(EMAIL)
  const second = await createMagicLink(EMAIL)
  assert.ok(first.token)
  assert.deepEqual(second, { token: '', cooldown: true })
})

test("OnlyTheOwnerGetsTheCompany holds (hardened-after-takeover): the owner signing in with a link signs the stranger out and clears the stranger's password", async () => {
  // An account a stranger took over before the first fix: their password and one session, and no
  // link ever opened from the inbox.
  const db = setup({ account: { id: 'pro-9', email: EMAIL, display_name: null, business_name: null, phone: null, shopify_customer_id: null, status_override: null, password_hash: await hashPassword(STRANGERS_PASSWORD), created_at: '2026-11-01' } })
  db.tables.pro_sessions.push({ id: 's-1', pro_user_id: 'pro-9', token_hash: hash('strangers-session'), expires_at: '2099-01-01' })
  // 1. The owner asks for a sign-in link and 2. opens it from the inbox (not a reset).
  const { token } = await createMagicLink(EMAIL)
  const url = `${SITE}/api/pro/auth/callback/?token=${token}`
  const res = await callback(Object.assign(new Request(url), { nextUrl: new URL(url) }))
  const ownersSession = /cs_pro_session=([0-9a-f]{64})/.exec(res.headers.get('set-cookie') || '')?.[1]
  assert.ok(ownersSession)
  // The first link the account ever opened: the stranger's session and password are gone.
  assert.equal(db.tables.pro_sessions.some((x) => x.token_hash === hash('strangers-session')), false)
  assert.equal(db.tables.pro_users[0].password_hash, null)
  assert.notEqual((await login(request(SITE, '/api/pro/auth/login/', { email: EMAIL, password: STRANGERS_PASSWORD }))).status, 200)
  // 3. Only the owner's browser reaches Kirk Roofing's portal.
  useSession('strangers-session')
  assert.equal((await getViewerState()).status, 'signed_out')
  useSession(ownersSession)
  assert.equal((await getViewerState()).viewer.contractor.id, KIRK)
})

test('holds: a later link (the email already proven) leaves the account\'s other sessions and password alone', async () => {
  const db = setup({ account: { id: 'pro-9', email: EMAIL, display_name: null, business_name: null, phone: null, shopify_customer_id: null, status_override: null, password_hash: await hashPassword('owners-own-password'), created_at: '2026-11-01' } })
  db.tables.pro_magic_links.push({ id: 'old', email: EMAIL, token_hash: hash('old'), expires_at: '2026-11-02', used_at: '2026-11-01T12:00:00Z' })
  db.tables.pro_sessions.push({ id: 's-phone', pro_user_id: 'pro-9', token_hash: hash('phone'), expires_at: '2099-01-01' })
  const { token } = await createMagicLink(EMAIL)
  const url = `${SITE}/api/pro/auth/callback/?token=${token}`
  await callback(Object.assign(new Request(url), { nextUrl: new URL(url) }))
  assert.ok(db.tables.pro_sessions.some((x) => x.id === 's-phone'), 'the phone stays signed in')
  assert.ok(db.tables.pro_users[0].password_hash)
})

test("OnlyTheOwnerGetsTheCompany holds (after 044): an account whose owner had opened links before a stranger set its password isn't linked through the stranger's password, and the owner's next link clears it", async () => {
  // As 044 leaves an account: the password has no password_set_at (nobody proved setting it), and the
  // owner opened a sign-in link back in October, before the stranger's sign-up set this password.
  const db = setup({ account: { id: 'pro-9', email: EMAIL, display_name: null, business_name: null, phone: null, shopify_customer_id: null, status_override: null, password_hash: await hashPassword(STRANGERS_PASSWORD), password_set_at: null, created_at: '2026-09-01' } })
  db.tables.pro_magic_links.push({ id: 'oct', email: EMAIL, token_hash: hash('oct'), expires_at: '2026-10-01T01:00:00Z', used_at: '2026-10-01T00:10:00Z' })
  // 1. The stranger signs in with the password: a password session, which proves nothing.
  const res = await login(request(SITE, '/api/pro/auth/login/', { email: EMAIL, password: STRANGERS_PASSWORD }))
  assert.equal(res.status, 200)
  useSession(sessionFrom(res))
  // 2. A portal page: not Kirk Roofing's.
  assert.notEqual((await getViewerState()).viewer?.contractor.id, KIRK)
  assert.equal(db.tables.contractor_members.some((m) => m.contractor_id === KIRK), false)
  // 3. The owner opens a sign-in link: the unproven password and every session go.
  const { token } = await createMagicLink(EMAIL)
  const url = `${SITE}/api/pro/auth/callback/?token=${token}`
  const cb = await callback(Object.assign(new Request(url), { nextUrl: new URL(url) }))
  const ownersSession = /cs_pro_session=([0-9a-f]{64})/.exec(cb.headers.get('set-cookie') || '')?.[1]
  assert.equal(db.tables.pro_users[0].password_hash, null)
  assert.notEqual((await login(request(SITE, '/api/pro/auth/login/', { email: EMAIL, password: STRANGERS_PASSWORD }))).status, 200)
  useSession(ownersSession)
  assert.equal((await getViewerState()).viewer.contractor.id, KIRK, 'the owner, from the link, becomes its owner')
})

test('holds (after 044): a password the owner set from a link keeps working, and its sessions are trusted', async () => {
  const db = setup({ account: { id: 'pro-9', email: EMAIL, display_name: null, business_name: null, phone: null, shopify_customer_id: null, status_override: null, password_hash: null, password_set_at: null, created_at: '2026-11-20' } })
  assert.equal((await forgot(request(SITE, '/api/pro/auth/forgot/', { email: EMAIL }))).status, 200)
  const res = await reset(request(SITE, '/api/pro/auth/reset/', { token: tokenIn(globalThis.__cs.mail.at(-1)), password: 'owners-own-password', confirm: 'owners-own-password' }))
  assert.equal(res.status, 200)
  assert.ok(db.tables.pro_users[0].password_set_at, 'set from a link: proven')
  const signedIn = await login(request(SITE, '/api/pro/auth/login/', { email: EMAIL, password: 'owners-own-password' }))
  assert.equal(signedIn.status, 200)
  useSession(sessionFrom(signedIn))
  assert.equal((await getViewerState()).viewer.contractor.id, KIRK, 'a password session from a proven password links')
  // A later link doesn't clear a proven password.
  const { token } = await createMagicLink(EMAIL)
  const url = `${SITE}/api/pro/auth/callback/?token=${token}`
  await callback(Object.assign(new Request(url), { nextUrl: new URL(url) }))
  assert.ok(db.tables.pro_users[0].password_hash)
})
