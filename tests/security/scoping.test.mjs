// Who can see and change what: a company's warranties stay with that company (G3), two admin
// actions stay inside their own resources (N7 / G9), staff password recovery never leaves someone
// without a working link (G12), a password change voids unused links (Should-fix 6), and the store
// checkout and legacy media routes only act on well-formed input.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, post, request, mail } from '../helpers.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'publishable'
process.env.AWS_ACCESS_KEY_ID = 'AKIAEXAMPLEEXAMPLE00'
process.env.AWS_SECRET_ACCESS_KEY = 'x'.repeat(40)
delete process.env.SHOPIFY_STOREFRONT_TOKEN
process.env.SHOPIFY_PUBLIC_DOMAIN = 'buy.crazyseal.com'

const { listContractorWarranties } = await import('@/lib/contractor/warranties')
const { setLeadStatus } = await import('@/lib/portal/admin/lead-actions')
const { POST: moveAssets } = await import('@/app/api/admin/assets/move/route')
const { POST: sitemapHealth } = await import('@/app/api/admin/sitemap/health/route')
const { requestPasswordLink } = await import('@/lib/portal/admin/password-setup')
const { POST: storeCheckout } = await import('@/app/api/store/checkout/route')
const { GET: legacyMedia } = await import('@/app/index.php/route')
const { POST: changePassword } = await import('@/app/api/pro/auth/password/route')
const { createSession, createMagicLink, consumeMagicLink } = await import('@/lib/pro/auth')
const { hashPassword } = await import('@/lib/pro/password')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')

const US = '11111111-1111-4111-8111-111111111111'
const THEM = '22222222-2222-4222-8222-222222222222'
const LEAD = '33333333-3333-4333-8333-333333333333'
const APPLICATION = '44444444-4444-4444-8444-444444444444'

function world(tables = {}) {
  resetLocalRateLimits()
  clearAdminCache()
  return setup({ tables: { staff: [], admin_role_permissions: [], admin_access_log: [], ...tables } })
}
function signIn(role, sections) {
  const db = globalThis.__cs.db
  db.tables.staff.push({ id: `staff-${role}`, auth_user_id: `auth-${role}`, name: 'Sam', email: `${role}@crazyseal.com`, role, is_active: true })
  // The saved permission matrix: this role gets exactly these sections.
  if (sections) for (const s of ['leads', 'applications', 'assets', 'sitemap']) db.tables.admin_role_permissions.push({ role, section: s, allowed: sections.includes(s) })
  globalThis.__cs.staffUserId = `auth-${role}`
}

test('a company sees its own warranties, not another company\'s that share an order number or a former member', async () => {
  world({
    warranty_registrations: [
      { id: 'r-ours', name: 'Ours', contractor_id: US, order_number: '#9001', filed_by_pro_user_id: 'pro-1', created_at: '2026-11-01' },
      { id: 'r-theirs-order', name: 'Their customer, same order number', contractor_id: THEM, order_number: '#9001', filed_by_pro_user_id: 'pro-9', created_at: '2026-11-02' },
      { id: 'r-theirs-member', name: 'Filed by our member while at their old company', contractor_id: THEM, order_number: '#7777', filed_by_pro_user_id: 'pro-1', created_at: '2026-11-03' },
      { id: 'r-unclaimed', name: 'Public form, our order, no company yet', contractor_id: null, order_number: '9001', filed_by_pro_user_id: null, created_at: '2026-11-04' },
    ],
    warranty_claims: [
      { id: 'c-theirs', name: 'Their claim', contractor_id: THEM, order_number: '#9001', warranty_registration_id: 'r-theirs-order', filed_by_pro_user_id: 'pro-9', created_at: '2026-11-05' },
      { id: 'c-ours', name: 'Our claim', contractor_id: US, order_number: '#9001', warranty_registration_id: 'r-ours', filed_by_pro_user_id: 'pro-1', created_at: '2026-11-06' },
    ],
    contractor_projects: [],
  })
  const team = [{ pro_user_id: 'pro-1', status: 'active', name: 'Chase', email: 'chase@example.com' }]
  const { registrations, claims } = await listContractorWarranties(US, team, ['#9001'])
  assert.deepEqual(registrations.map((r) => r.id).sort(), ['r-ours', 'r-unclaimed'])
  assert.deepEqual(claims.map((c) => c.id), ['c-ours'])
})

test('an applications-only role can change an application\'s status but not any other lead\'s', async () => {
  const db = world({ leads: [{ id: LEAD, lead_type: 'quote', status: 'new' }, { id: APPLICATION, lead_type: 'business', status: 'new' }] })
  signIn('staff', ['applications'])
  const refused = await setLeadStatus(LEAD, 'contacted')
  assert.equal(refused.ok, false)
  assert.equal(db.tables.leads[0].status, 'new', 'a purchase lead is untouched')
  assert.equal((await setLeadStatus(APPLICATION, 'contacted')).ok, true)
  assert.equal(db.tables.leads[1].status, 'contacted')
  assert.equal((await setLeadStatus('not-an-id', 'contacted')).ok, false)
})

test('site assets can only be moved within site-assets/, and the sitemap checker only checks this site', async () => {
  world()
  signIn('developer')
  const move = (fileKeys, targetFolder) => post(moveAssets, '/api/admin/assets/move/', { fileKeys, targetFolder })
  for (const keys of [['user-uploads/roof-docs/c-1/invoice.pdf'], ['gravity-forms/4-abc/2020/05/photo.jpg'], ['site-assets/../user-uploads/x.jpg'], ['site-assets/a.jpg', 'user-uploads/b.jpg'], [42]]) {
    assert.equal((await move(keys, 'hero')).status, 400, JSON.stringify(keys))
  }
  assert.equal((await move(['site-assets/a.jpg'], '../user-uploads')).status, 400, 'nor out of it')
  const check = (paths) => post(sitemapHealth, '/api/admin/sitemap/health/', { paths })
  for (const paths of [['/\\evil.example/x'], ['//evil.example/x'], ['https://evil.example/'], ['/ok', '/\\\\evil.example']]) assert.equal((await check(paths)).status, 400, JSON.stringify(paths))
})

test('the sitemap check follows redirects on this site only: one to another site is reported, not fetched (review round 1)', async () => {
  world()
  // The Site area (Sitemap among it) is Developers only since 2026-12-05.
  signIn('developer')
  const fetched = []
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url))
    fetched.push(u.href)
    assert.equal(init.redirect, 'manual')
    if (u.pathname === '/old/') return new Response(null, { status: 301, headers: { location: '/new/' } })
    if (u.pathname === '/new/') return new Response(null, { status: 200 })
    if (u.pathname === '/shop-link/') return new Response(null, { status: 302, headers: { location: 'https://internal.example/admin' } })
    return new Response(null, { status: 404 })
  }
  const res = await post(sitemapHealth, '/api/admin/sitemap/health/', { paths: ['/old/', '/shop-link/'] })
  const { results } = await res.json()
  assert.deepEqual(results.find((r) => r.path === '/old/'), { path: '/old/', status: 200, redirected: true, finalUrl: 'https://crazyseal.com/new/' })
  assert.deepEqual(results.find((r) => r.path === '/shop-link/'), { path: '/shop-link/', status: 302, redirected: true, finalUrl: 'https://internal.example/admin', offsite: true })
  assert.ok(!fetched.some((u) => u.startsWith('https://internal.example')), 'the other site was never fetched')
})

test('staff recovery: the earlier link keeps working when the new one can\'t be sent, and stops once it is', async () => {
  const staff = [{ id: 's1', name: 'Sam Staff', email: 'Sam@CrazySeal.com', auth_user_id: 'auth-1', is_active: true }]
  const earlier = { id: 'l-old', auth_user_id: 'auth-1', email: 'sam@crazyseal.com', token_hash: 'old', expires_at: new Date(Date.now() + 3_600_000).toISOString(), used_at: null, created_at: new Date(Date.now() - 7_200_000).toISOString() }
  let db = world({ staff, staff_password_setups: [{ ...earlier }] })
  globalThis.__cs.mailFails = 'ETIMEDOUT'
  const original = console.error
  console.error = () => {}
  try {
    await requestPasswordLink('sam@crazyseal.com', 'https://crazyseal.com')
  } finally {
    console.error = original
  }
  assert.equal(mail().length, 0)
  assert.equal(db.tables.staff_password_setups.find((l) => l.id === 'l-old').used_at, null, 'Gmail was down: the link they already have still works')
  assert.ok(db.tables.staff_password_setups.find((l) => l.id !== 'l-old').used_at, 'and the link nobody received is void')

  db = world({ staff, staff_password_setups: [{ ...earlier }] })
  await requestPasswordLink('SAM@crazyseal.com', 'https://crazyseal.com')
  assert.equal(mail().length, 1)
  assert.equal(mail()[0].to, 'sam@crazyseal.com', 'sent to the address on the staff row')
  assert.ok(db.tables.staff_password_setups.find((l) => l.id === 'l-old').used_at, 'the earlier link is void now')
  assert.equal(db.tables.staff_password_setups.filter((l) => !l.used_at).length, 1)
})

test('staff recovery never guesses between look-alike addresses', async () => {
  const db = world({
    staff: [{ id: 's1', name: 'Sam', email: 'sam@crazyseal.com', auth_user_id: 'auth-1', is_active: true }, { id: 's2', name: 'Sam Too', email: 'SAM@crazyseal.com', auth_user_id: 'auth-2', is_active: true }],
    staff_password_setups: [],
  })
  const original = console.error
  console.error = () => {}
  try {
    await requestPasswordLink('sam@crazyseal.com', 'https://crazyseal.com')
    await requestPasswordLink('s_m@crazyseal.com', 'https://crazyseal.com') // "_" is a wildcard in a pattern; here it is just a character
    await requestPasswordLink('%@crazyseal.com', 'https://crazyseal.com')
  } finally {
    console.error = original
  }
  assert.equal(mail().length, 0)
  assert.equal(db.tables.staff_password_setups.length, 0)
})

test('changing the Pro Hub password voids sign-in links that were never used', async () => {
  const db = world({ pro_users: [{ id: 'pro-1', email: 'mike@mikesroofing.com', password_hash: await hashPassword('old-password-123'), last_magic_link_at: null }], pro_sessions: [], pro_magic_links: [] })
  const { token } = await createMagicLink('mike@mikesroofing.com', { createIfMissing: false })
  assert.ok(token)
  globalThis.__cs.cookies.set('cs_pro_session', await createSession('pro-1'))
  assert.equal((await post(changePassword, '/api/pro/auth/password/', { current: 'old-password-123', password: 'new-password-456', confirm: 'new-password-456' })).status, 200)
  assert.equal(await consumeMagicLink(token), null, 'the link from before the change no longer signs anyone in')
  // Voided by expiry, not marked used: used_at means someone opened the link (emailProven, 055).
  assert.ok(Date.parse(db.tables.pro_magic_links[0].expires_at) <= Date.now())
  assert.equal(db.tables.pro_magic_links[0].used_at ?? null, null)
})

test('store checkout takes a real, bounded list of variants and nothing else', async () => {
  world()
  const cart = (items, opts) => post(storeCheckout, '/api/store/checkout/', { items }, opts)
  for (const items of [
    null, [], 'x', [null], [[]], [{ variantId: 123, quantity: 1 }], [{ variantId: 'gid://shopify/ProductVariant/1', quantity: 0 }], [{ variantId: 'gid://shopify/ProductVariant/1', quantity: 1000 }],
    [{ variantId: 'gid://shopify/ProductVariant/1"}){evil', quantity: 1 }], [{ variantId: 'gid://shopify/Product/1', quantity: 1 }],
    Array.from({ length: 51 }, (_, i) => ({ variantId: String(i + 1), quantity: 1 })),
  ]) {
    assert.equal((await cart(items)).status, 400, JSON.stringify(items)?.slice(0, 60))
  }
  const ok = await cart([{ variantId: 'gid://shopify/ProductVariant/42', quantity: 2, extra: 'ignored' }, { variantId: '43', quantity: 1 }])
  assert.equal(ok.status, 200)
  assert.match((await ok.json()).url, /^https:\/\/buy\.crazyseal\.com\/cart\/42:2,43:1/)
  let last
  for (let i = 0; i < 31; i++) last = await cart([{ variantId: '42', quantity: 1 }], { ip: '198.51.100.20' })
  assert.equal(last.status, 429)
})

test('an old Gravity Forms download link can only lead to a file in its own form\'s folder', async () => {
  world()
  globalThis.fetch = async () => new Response(null, { status: 404 })
  const open = (query) => legacyMedia(request(`/index.php?${query}`))
  const good = await open('gf-download=2020%2F05%2FIMG_6547.jpeg&form-id=4')
  assert.equal(good.headers.get('location'), 'https://media.crazyseal.com/gravity-forms/4-da9fb5521a526a6657587613b14048ee/2020/05/IMG_6547.jpeg')
  for (const query of ['gf-download=..%2F..%2Fuser-uploads%2Froof-docs%2Fc-1%2Finvoice.pdf&form-id=4', 'gf-download=%2Fetc%2Fpasswd', 'gf-download=2020%2F..%2F..%2Fx.jpg', 'gf-download=%E0%A4%A', 'gf-download=a%5C..%5Cb', 'gf-download=https%3A%2F%2Fevil.example%2Fx']) {
    const res = await open(query)
    assert.equal(res.headers.get('location'), 'https://crazyseal.com/', query)
  }
})

test('someone who left a company no longer sees the registrations they filed for it (R6)', async () => {
  const { loadJobsForPro } = await import('@/lib/pro/context')
  world({
    contractor_members: [{ pro_user_id: 'pro-1', contractor_id: US, status: 'active' }],
    warranty_registrations: [
      { id: 'r-old-company', name: 'Old company customer', email: 'customer@example.com', contractor_id: THEM, filed_by_pro_user_id: 'pro-1', created_at: '2026-10-01' },
      { id: 'r-now', name: 'Current company customer', email: 'c2@example.com', contractor_id: US, filed_by_pro_user_id: 'pro-1', created_at: '2026-10-02' },
      { id: 'r-personal', name: 'Filed before any company', email: 'c3@example.com', contractor_id: null, filed_by_pro_user_id: 'pro-1', created_at: '2026-10-03' },
      { id: 'r-installer-elsewhere', name: 'Installed for the old company', email: 'c4@example.com', installer_email: 'mike@mikesroofing.com', contractor_id: THEM, created_at: '2026-10-04' },
      { id: 'r-own-roof', name: 'His own roof, done by another company', email: 'mike@mikesroofing.com', contractor_id: THEM, created_at: '2026-10-05' },
    ],
    warranty_claims: [], warranty_transfers: [],
  })
  const jobs = await loadJobsForPro({ user: { id: 'pro-1', email: 'mike@mikesroofing.com' }, statuses: [], customer: null, orders: [], shopifyError: null })
  assert.deepEqual(jobs.registrations.map((r) => r.id).sort(), ['r-now', 'r-own-roof', 'r-personal'])
})

test('a claim or transfer is tied only to the asker’s own registration for that order number (R6)', async () => {
  const { POST: publicClaim } = await import('@/app/api/warranty/claim/route')
  const { POST: transfer } = await import('@/app/api/warranty/transfer/route')
  const db = world({
    warranty_registrations: [
      { id: 'r-ruth', order_number: '#9001', email: 'ruth@example.com', contractor_id: null, created_at: '2026-10-01' },
      { id: 'r-newer-stranger', order_number: '9001', email: 'stranger@example.com', contractor_id: THEM, created_at: '2026-11-01' },
    ],
    warranty_claims: [], warranty_transfers: [], outbox: [],
  })
  const base = { name: 'X', failure_description: 'Leak', turnstile_token: 'ok', order_number: '9001' }
  await post(publicClaim, '/api/warranty/claim/', { ...base, email: 'Ruth@Example.com' }, { ip: '203.0.113.51' })
  await post(publicClaim, '/api/warranty/claim/', { ...base, email: 'eve@example.com' }, { ip: '203.0.113.52' })
  assert.deepEqual(db.tables.warranty_claims.map((c) => c.warranty_registration_id), ['r-ruth', null], 'not the newer registration of someone else with the same number')
  const t = { new_owner_name: 'Nora', new_owner_email: 'nora@example.com', order_number: '#9001', turnstile_token: 'ok' }
  await post(transfer, '/api/warranty/transfer/', { ...t, original_owner_email: 'ruth@example.com' }, { ip: '203.0.113.53' })
  await post(transfer, '/api/warranty/transfer/', { ...t, original_owner_email: 'eve@example.com' }, { ip: '203.0.113.54' })
  assert.deepEqual(db.tables.warranty_transfers.map((x) => x.warranty_registration_id), ['r-ruth', null])
})

test('a sign-in that checked the old password just before it changed gets no working session (R10)', async () => {
  const { POST: login } = await import('@/app/api/pro/auth/login/route')
  const { getProUserFromToken } = await import('@/lib/pro/auth')
  const db = world({ pro_users: [{ id: 'pro-1', email: 'mike@mikesroofing.com', password_hash: await hashPassword('old-password-123'), credential_version: 0 }], pro_sessions: [], pro_magic_links: [], rate_limits: [] })
  globalThis.__cs.cookies.set('cs_pro_session', await createSession('pro-1', { version: 0 }))
  // Two requests at once: a sign-in with the old password, held just before it saves its session
  // (it has already checked the password), and the owner changing the password from their session.
  let release
  const held = new Promise((r) => (release = r))
  let reachedSave
  const atSave = new Promise((r) => (reachedSave = r))
  let first = true
  db.hooks.before.push(async ({ table, op }) => {
    if (table === 'pro_sessions' && op === 'insert' && first) {
      first = false
      reachedSave()
      await held
    }
  })
  const signIn = login(request('/api/pro/auth/login/', { method: 'POST', body: { email: 'mike@mikesroofing.com', password: 'old-password-123', turnstileToken: 'ok' }, ip: '203.0.113.77' }))
  await atSave
  const change = await post(changePassword, '/api/pro/auth/password/', { current: 'old-password-123', password: 'new-password-456', confirm: 'new-password-456' })
  assert.equal(change.status, 200)
  release()
  const signedIn = await signIn
  assert.equal(signedIn.status, 200, 'the old password was right when it was checked')
  const staleToken = (signedIn.headers.get('set-cookie') || '').match(/cs_pro_session=([0-9a-f]{64})/)[1]
  assert.equal(await getProUserFromToken(staleToken), null, 'but the session it made is refused: the password changed first')
  const freshToken = (change.headers.get('set-cookie') || '').match(/cs_pro_session=([0-9a-f]{64})/)[1]
  assert.equal((await getProUserFromToken(freshToken))?.id, 'pro-1', 'the browser that changed it stays signed in')
})

test('a session left over from before a password change stops working even if it was not deleted (R10)', async () => {
  const { getProUserFromToken, setPasswordHash } = await import('@/lib/pro/auth')
  const db = world({ pro_users: [{ id: 'pro-1', email: 'mike@mikesroofing.com', password_hash: 'x', credential_version: 3 }], pro_sessions: [], pro_magic_links: [] })
  const old = await createSession('pro-1', { version: 3 })
  await setPasswordHash('pro-1', await hashPassword('another-password-1'))
  // A copy of the old session row that survived (the clean-up failed, or it raced in afterwards).
  db.tables.pro_sessions.push({ id: 's-left', pro_user_id: 'pro-1', token_hash: (await import('node:crypto')).createHash('sha256').update(old).digest('hex'), expires_at: new Date(Date.now() + 86_400_000).toISOString(), credential_version: 3 })
  assert.equal(db.tables.pro_users[0].credential_version, 4)
  assert.equal(await getProUserFromToken(old), null)
})

test('a token issued before a login became a staff login does not carry the staff role (R10)', async () => {
  const db = world()
  db.tables.staff.push({ id: 'staff-new', auth_user_id: 'auth-new', name: 'New', email: 'new@crazyseal.com', role: 'admin', is_active: true, sessions_valid_from: new Date().toISOString() })
  globalThis.__cs.staffUserId = 'auth-new'
  globalThis.__cs.staffTokenIssuedAt = Date.now() - 10 * 60_000
  const { getPortalAdmin } = await import('@/lib/portal/admin/auth')
  clearAdminCache()
  assert.equal(await getPortalAdmin(), null, 'a token from before')
  globalThis.__cs.staffTokenIssuedAt = Date.now() + 1000
  clearAdminCache()
  assert.equal((await getPortalAdmin())?.email, 'new@crazyseal.com', 'a session started since')
  delete globalThis.__cs.staffTokenIssuedAt
  void db
})

test('two recovery requests at once leave the newer emailed link working (R15)', async () => {
  const staff = [{ id: 's1', name: 'Sam Staff', email: 'sam@crazyseal.com', auth_user_id: 'auth-1', is_active: true }]
  const db = world({ staff, staff_password_setups: [], rate_limits: [] })
  // Each insert gets its own moment, as Postgres gives each transaction its own now().
  let tick = Date.now()
  db.hooks.before.push(({ table, op, query }) => {
    if (table === 'staff_password_setups' && op === 'insert') query.payload = query.payload.map((r) => ({ ...r, created_at: new Date((tick += 5)).toISOString() }))
  })
  await Promise.all([requestPasswordLink('sam@crazyseal.com', 'https://crazyseal.com'), requestPasswordLink('sam@crazyseal.com', 'https://crazyseal.com')])
  assert.equal(mail().length, 2, 'both were sent')
  const live = db.tables.staff_password_setups.filter((l) => !l.used_at)
  assert.equal(live.length, 1, 'one link works: the newer')
  const newest = [...db.tables.staff_password_setups].sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0]
  assert.equal(live[0].id, newest.id)
})

test('the hourly cap on recovery links holds for requests at once (R15)', async () => {
  const staff = [{ id: 's1', name: 'Sam Staff', email: 'sam@crazyseal.com', auth_user_id: 'auth-1', is_active: true }]
  const db = world({ staff, staff_password_setups: [], rate_limits: [] })
  await Promise.all(Array.from({ length: 8 }, () => requestPasswordLink('sam@crazyseal.com', 'https://crazyseal.com')))
  assert.equal(db.tables.staff_password_setups.length, 3, 'three an hour, however many arrive together')
  assert.equal(mail().length, 3)
})

test('staff recovery: a token issued before the new password stops working at once (final check, R10)', async () => {
  const { createHash } = await import('node:crypto')
  const { completePasswordSetup } = await import('@/lib/portal/admin/password-setup')
  const { getPortalAdmin } = await import('@/lib/portal/admin/auth')
  const TOKEN = 'r'.repeat(40)
  const db = world({
    staff: [{ id: 's1', name: 'Sam', email: 'sam@crazyseal.com', auth_user_id: 'auth-1', role: 'admin', is_active: true, sessions_valid_from: null }],
    staff_password_setups: [{ id: 'l1', auth_user_id: 'auth-1', email: 'sam@crazyseal.com', token_hash: createHash('sha256').update(TOKEN).digest('hex'), expires_at: new Date(Date.now() + 3_600_000).toISOString(), used_at: null }],
  })
  db.auth = { admin: { updateUserById: async () => ({ data: {}, error: null }), generateLink: async () => ({ data: null, error: { message: 'fake: no auth server' } }) } }
  // Someone holds a token for the login, issued an hour ago (before the recovery).
  globalThis.__cs.staffUserId = 'auth-1'
  globalThis.__cs.staffTokenIssuedAt = Date.now() - 3_600_000
  assert.ok(await getPortalAdmin(), 'it works before')
  const quiet = console.error
  console.error = () => {}
  try {
    assert.equal((await completePasswordSetup(TOKEN, 'a-new-long-password-1', 'a-new-long-password-1')).ok, true)
  } finally {
    console.error = quiet
  }
  assert.equal(await getPortalAdmin(), null, 'the old token is refused, even though Supabase would still accept it until it expires')
  globalThis.__cs.staffTokenIssuedAt = Date.now() + 1000
  assert.ok(await getPortalAdmin(), 'a sign-in with the new password works')
  delete globalThis.__cs.staffTokenIssuedAt
})

test('a Pro reset link: used and the password written in one step, and refused once the password changed after it was sent (final check, R10)', async () => {
  const { POST: reset } = await import('@/app/api/pro/auth/reset/route')
  const { createMagicLink, setPasswordHash, getProUserFromToken } = await import('@/lib/pro/auth')
  const { verifyPassword } = await import('@/lib/pro/password')
  const db = world({ pro_users: [{ id: 'pro-1', email: 'mike@mikesroofing.com', password_hash: await hashPassword('old-password-123'), credential_version: 0, last_magic_link_at: null }], pro_sessions: [], pro_magic_links: [], rate_limits: [] })
  const sendReset = (token, password) => post(reset, '/api/pro/auth/reset/', { token, password, confirm: password })

  // The link was sent; then the owner changed the password (version 1), and the old link wasn't voided.
  const { token: stale } = await createMagicLink('mike@mikesroofing.com', { createIfMissing: false })
  await setPasswordHash('pro-1', await hashPassword('changed-password-789'))
  const refused = await sendReset(stale, 'reset-password-000')
  assert.equal(refused.status, 400)
  assert.equal((await refused.json()).error, 'That link expired or was already used. Request a new one.', 'main\'s message')
  assert.ok(await verifyPassword('changed-password-789', db.tables.pro_users[0].password_hash), 'the newer password stands')

  // A link sent after the change works, and the link is used up by the same step that writes the password.
  db.tables.pro_users[0].last_magic_link_at = null
  const { token: fresh } = await createMagicLink('mike@mikesroofing.com', { createIfMissing: false })
  let wrote = 0
  db.hooks.before.push(({ table, op }) => {
    if (table === 'pro_users' && op === 'update') wrote++
  })
  const ok = await sendReset(fresh, 'reset-password-000')
  assert.equal(ok.status, 200)
  assert.ok(await verifyPassword('reset-password-000', db.tables.pro_users[0].password_hash))
  assert.equal(wrote, 0, 'no separate write: the link and the password went in one step (pro_reset_password)')
  const session = (ok.headers.get('set-cookie') || '').match(/cs_pro_session=([0-9a-f]{64})/)[1]
  assert.equal((await getProUserFromToken(session))?.id, 'pro-1')
  assert.equal((await sendReset(fresh, 'another-password-1')).status, 400, 'used once only')
})
