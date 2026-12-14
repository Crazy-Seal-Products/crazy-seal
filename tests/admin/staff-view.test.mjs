// A Developer's View as of a staff member (getStaffView in src/lib/portal/admin/auth.ts): they see
// the admin as that person does, and nothing can be saved or sent while they look. Only Developers,
// only active staff below Developer, logged, and ended by signing out.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setup, request } from '../helpers.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'publishable'

const auth = await import('@/lib/portal/admin/auth')
const { startStaffView } = await import('@/lib/portal/admin/staff-view-actions')
const { POST: exitView } = await import('@/app/api/admin/staff-view/exit/route')
const { hasEndedStaffView } = await import('@/lib/portal/admin/staff-view')
const { checkStaffSession } = await import('@/lib/portal/actions')
const { setLeadStatus } = await import('@/lib/portal/admin/lead-actions')
const { getMyAccount } = await import('@/lib/portal/admin/account-actions')
const { DEFAULT_PERMISSIONS } = await import('@/lib/portal/admin/sections')
const { STAFF_VIEW_COOKIE, STAFF_VIEW_REFUSED, staffViewCookieValue } = await import('@/lib/portal/admin/staff-view-cookie')
const { proxy } = await import('@/proxy')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')

const LEAD = '33333333-3333-4333-8333-333333333333'

function world() {
  clearAdminCache()
  const db = setup({ tables: { staff: [], admin_role_permissions: [], admin_access_log: [], leads: [{ id: LEAD, lead_type: 'quote', status: 'new' }] } })
  const person = (role, name, extra = {}) => {
    const row = { id: randomUUID(), auth_user_id: `auth-${randomUUID()}`, name, email: `${name.toLowerCase()}@crazyseal.com`, role, is_active: true, ...extra }
    db.tables.staff.push(row)
    return row
  }
  return { db, dev: person('developer', 'Dana'), rep: person('sales_rep', 'Sam'), admin: person('admin', 'Ali'), dev2: person('developer', 'Drew'), gone: person('sales_rep', 'Gail', { is_active: false }) }
}

const signIn = (row) => (globalThis.__cs.staffUserId = row.auth_user_id)
const viewing = (row) => globalThis.__cs.cookies.set(STAFF_VIEW_COOKIE, staffViewCookieValue(row.id))
/** This request is a server action call (what Next.js marks with the Next-Action header). */
const asAction = () => globalThis.__cs.headers.set('next-action', 'abc123')
const redirected = (fn) =>
  fn().then(
    () => null,
    (err) => err.redirectTo ?? Promise.reject(err),
  )

test('a Developer sees the admin as the Sales rep: their sections, their name, and Users & roles closed', async () => {
  const { dev, rep } = world()
  signIn(dev)
  viewing(rep)
  const me = await auth.getPortalAdmin()
  assert.equal(me.email, rep.email)
  assert.equal(me.role, 'sales_rep')
  assert.deepEqual(me.viewedBy, { email: dev.email, name: 'Dana' })
  assert.deepEqual((await auth.getAdminSections()).sort(), [...DEFAULT_PERMISSIONS.sales_rep].sort())
  assert.equal(await redirected(() => auth.requirePortalAdmin('users')), '/portal/admin/no-access/?section=users')
  assert.equal((await auth.getSignedInAdmin()).email, dev.email, 'who really signed in')
})

test('during a View as a server action changes nothing, and lands on the page that says so', async () => {
  const { db, dev, rep } = world()
  signIn(dev)
  viewing(rep)
  asAction()
  assert.equal(await redirected(() => setLeadStatus(LEAD, 'contacted')), STAFF_VIEW_REFUSED)
  assert.equal(db.tables.leads[0].status, 'new')
  assert.equal(await redirected(() => auth.getAdminSections()), STAFF_VIEW_REFUSED, 'a section check alone stops too')
  // An action that only reads still runs: the account menu shows who they're looking as.
  db.auth = { admin: { getUserById: async () => ({ data: { user: { last_sign_in_at: null } } }) } }
  const account = await getMyAccount()
  assert.equal(account.email, rep.email)
})

test('the same server action works as the Developer once the view ends', async () => {
  const { db, dev, rep } = world()
  signIn(dev)
  viewing(rep)
  asAction()
  // "Back to my view" is a plain form post (no Next-Action header), so it works without JavaScript too.
  const res = await exitView(request('/api/admin/staff-view/exit/', { method: 'POST', body: '' }))
  assert.equal(res.status, 303)
  assert.equal(new URL(res.headers.get('location')).pathname, '/portal/admin/staff-view/', 'back to View as staff, to pick the next person')
  assert.equal(globalThis.__cs.cookies.has(STAFF_VIEW_COOKIE), false)
  assert.equal(db.tables.admin_access_log.at(-1).action, 'staff_view_end')
  assert.equal(db.tables.admin_access_log.at(-1).actor_email, dev.email)
  assert.equal((await setLeadStatus(LEAD, 'contacted')).ok, true)
  assert.equal(db.tables.leads[0].status, 'contacted')
})

test('the cookie gives nobody else anything: not to a Sales rep, not of a Developer, an inactive login or yourself', async () => {
  const { db, dev, rep, admin, dev2, gone } = world()
  // A Sales rep holding a cookie that names an Admin is still themselves, and their actions still run.
  signIn(rep)
  viewing(admin)
  assert.equal((await auth.getPortalAdmin()).email, rep.email)
  assert.equal(await auth.getStaffView(), null)
  asAction()
  assert.equal((await setLeadStatus(LEAD, 'contacted')).ok, true)
  assert.equal(db.tables.leads[0].status, 'contacted')
  // A Developer can't look as another Developer, a login with access off, or themselves.
  signIn(dev)
  globalThis.__cs.headers.delete('next-action')
  for (const who of [dev2, gone, dev]) {
    viewing(who)
    assert.equal((await auth.getPortalAdmin()).email, dev.email, who.name)
  }
  // An ended view is no view.
  globalThis.__cs.cookies.set(STAFF_VIEW_COOKIE, staffViewCookieValue(rep.id, Date.now() - 3 * 3600_000))
  assert.equal((await auth.getPortalAdmin()).email, dev.email)
})

test('only a Developer starts a view; it is logged first, and opens on their start page', async () => {
  const { db, dev, rep, admin, dev2 } = world()
  signIn(admin)
  asAction()
  const refused = await startStaffView(rep.id)
  assert.equal(refused.ok, false)
  assert.equal(globalThis.__cs.cookies.has(STAFF_VIEW_COOKIE), false)

  signIn(dev)
  assert.equal((await startStaffView(dev2.id)).ok, false, 'not another Developer')
  assert.equal(await redirected(() => startStaffView(rep.id)), '/portal/admin/today/', 'a Sales rep starts on Your day')
  assert.match(globalThis.__cs.cookies.get(STAFF_VIEW_COOKIE), new RegExp(`^${rep.id}\\.`))
  const line = db.tables.admin_access_log.at(-1)
  assert.deepEqual([line.action, line.actor_email, line.target_email], ['staff_view', dev.email, rep.email])

  // No log line, no view.
  globalThis.__cs.cookies.delete(STAFF_VIEW_COOKIE)
  db.missingColumns = { admin_access_log: ['target_email'] }
  const unlogged = await startStaffView(admin.id)
  assert.equal(unlogged.ok, false)
  assert.equal(globalThis.__cs.cookies.has(STAFF_VIEW_COOKIE), false)
})

test('a view that no longer counts can be cleared, and a sign-in from a password link clears it', async () => {
  const { db, dev, rep } = world()
  signIn(dev)
  viewing(rep)
  assert.equal(await hasEndedStaffView(), false)
  // The rep's access is turned off: the view ends, but the cookie would still have the proxy refuse API writes.
  db.tables.staff.find((r) => r.id === rep.id).is_active = false
  assert.equal(await hasEndedStaffView(), true)
  const res = await exitView(request('/api/admin/staff-view/exit/', { method: 'POST', body: '' }))
  assert.equal(new URL(res.headers.get('location')).pathname, '/portal/admin/')
  assert.equal(globalThis.__cs.cookies.has(STAFF_VIEW_COOKIE), false)
  assert.ok(!db.tables.admin_access_log.some((l) => l.action === 'staff_view_end'), 'no end logged for a view that had already ended')
  viewing(rep)
  assert.equal(await checkStaffSession(), true)
  assert.equal(globalThis.__cs.cookies.has(STAFF_VIEW_COOKIE), false)
})

test('signing out ends the view', async () => {
  const { dev, rep } = world()
  signIn(dev)
  viewing(rep)
  await auth.endAdminSession()
  assert.equal(globalThis.__cs.cookies.has(STAFF_VIEW_COOKIE), false)
})

test('the proxy refuses API changes and plain form posts during a view, and lets reads, actions and exits through', async () => {
  const { rep } = world()
  const cookies = { [STAFF_VIEW_COOKIE]: staffViewCookieValue(rep.id) }
  const withJar = (req) => Object.assign(req, { cookies: { ...req.cookies, getAll: () => Object.entries(cookies).map(([name, value]) => ({ name, value })) } })
  const call = (path, opts = {}) => proxy(withJar(request(path, { cookies, ...opts })))

  const api = await call('/api/admin/jobs/run/', { method: 'POST', body: { job: 'x' } })
  assert.equal(api.status, 403)
  assert.match((await api.json()).error, /Back to my view/)
  assert.equal((await call('/api/quotes/', { method: 'POST', body: {} })).status, 403, 'any API change, not only /api/admin')

  // A form the browser posts as a page gets the page that explains, under /api/ too (View as and
  // Open portal post to /api/admin/view-as/ in a new tab); a script's call gets JSON.
  const refusedPage = (res) => new URL(res.headers.get('location')).pathname + new URL(res.headers.get('location')).search
  const form = await call('/portal/admin/leads/', { method: 'POST', body: 'a=1', headers: { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-mode': 'navigate' } })
  assert.equal(form.status, 303)
  assert.equal(refusedPage(form), STAFF_VIEW_REFUSED)
  const openPortal = await call('/api/admin/view-as/', { method: 'POST', body: 'contractor_id=x', headers: { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-mode': 'navigate' } })
  assert.equal(openPortal.status, 303)
  assert.equal(refusedPage(openPortal), STAFF_VIEW_REFUSED)
  // New contractor demo (a form to a new tab) takes getPortalAdmin, which answers as the person being
  // viewed: this refusal is what stops it deleting their demo and starting a View as in their name.
  const demo = await call('/api/admin/view-as/demo/', { method: 'POST', body: '', headers: { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-mode': 'navigate' } })
  assert.equal(demo.status, 303)
  assert.equal(refusedPage(demo), STAFF_VIEW_REFUSED)
  const noFetchHeaders = await call('/api/admin/view-as/', { method: 'POST', body: 'contractor_id=x', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'text/html,application/xhtml+xml' } })
  assert.equal(noFetchHeaders.status, 303, 'an older browser: by its Accept header')
  const upload = await call('/portal/admin/projects/upload/', { method: 'POST', body: '--x--', headers: { 'content-type': 'multipart/form-data; boundary=x', 'sec-fetch-mode': 'cors', accept: '*/*' } })
  assert.equal(upload.status, 403)
  assert.match((await upload.json()).error, /Back to my view/)
  assert.notEqual((await call('/api/admin/staff-view/exit/', { method: 'POST', body: '', headers: { 'sec-fetch-mode': 'navigate' } })).status, 403, 'Back to my view itself')

  // A server action goes on to getPortalAdmin, which knows who signed in.
  assert.notEqual((await call('/portal/admin/leads/', { method: 'POST', body: '[]', headers: { 'next-action': 'abc', 'content-type': 'text/plain;charset=UTF-8' } })).status, 403)
  assert.notEqual((await call('/api/admin/view-as/exit/', { method: 'POST', body: {} })).status, 403, 'ending a contractor view')
  assert.notEqual((await call('/api/admin/quotes/customers/?q=sam')).status, 403, 'reads')

  // No cookie, or an ended one: nothing changes.
  assert.notEqual((await proxy(request('/api/admin/jobs/run/', { method: 'POST', body: {} }))).status, 403)
  const ended = { [STAFF_VIEW_COOKIE]: staffViewCookieValue(rep.id, Date.now() - 3 * 3600_000) }
  assert.notEqual((await proxy(request('/api/admin/jobs/run/', { method: 'POST', body: {}, cookies: ended }))).status, 403)
})

test('the Dashboard (once Your day) is on for every role out of the box, Staff too since 2026-12-10', () => {
  assert.ok(DEFAULT_PERMISSIONS.admin.includes('today'))
  assert.ok(DEFAULT_PERMISSIONS.sales_rep.includes('today'))
  assert.ok(DEFAULT_PERMISSIONS.staff.includes('today'))
})

test('View as staff is for Developers only: no other role has it, a saved permission can’t give it, and a view shuts it', async () => {
  const { db, dev, rep, admin } = world()
  for (const role of ['admin', 'staff', 'sales_rep']) assert.ok(!DEFAULT_PERMISSIONS[role].includes('staff_view'), role)
  db.tables.admin_role_permissions.push({ role: 'admin', section: 'staff_view', allowed: true })
  signIn(admin)
  assert.equal(await redirected(() => auth.requirePortalAdmin('staff_view')), '/portal/admin/no-access/?section=staff_view')
  clearAdminCache()
  signIn(dev)
  assert.equal((await auth.requirePortalAdmin('staff_view')).email, dev.email)
  // While a Developer looks as someone, the page is shut (it's the viewed person's sections); "Back to my view" comes first.
  clearAdminCache()
  viewing(rep)
  assert.equal(await redirected(() => auth.requirePortalAdmin('staff_view')), '/portal/admin/no-access/?section=staff_view')
})

test('the list on View as staff: active staff below Developer with a login, never yourself or a backup login', async () => {
  const { canViewAsStaff } = await import('@/lib/portal/admin/users')
  const me = { email: 'dana@crazyseal.com', role: 'developer' }
  const row = (extra) => ({ key: 'staff:x', type: 'staff', name: 'Sam', email: 'sam@crazyseal.com', role: 'sales_rep', status: 'active', staffId: randomUUID(), backup: false, ...extra })
  assert.equal(canViewAsStaff(me, row()), true)
  assert.equal(canViewAsStaff(me, row({ role: 'admin', status: 'never' })), true, 'never signed in, but has a login')
  assert.equal(canViewAsStaff(me, row({ status: 'off' })), false, 'access off or no login')
  assert.equal(canViewAsStaff(me, row({ role: 'developer' })), false)
  assert.equal(canViewAsStaff(me, row({ email: me.email })), false, 'yourself')
  assert.equal(canViewAsStaff(me, row({ backup: true })), false, 'a backup login signs in as a Developer')
  assert.equal(canViewAsStaff(me, row({ type: 'dealer' })), false)
  assert.equal(canViewAsStaff({ ...me, role: 'admin' }, row()), false, 'only Developers')
  assert.equal(canViewAsStaff({ ...me, viewedBy: { email: 'x', name: 'X' } }, row()), false, 'not while already looking as someone')
})
