// Replays the View as model's new paths (docs/statecharts/view-as, today.cfg, 2026-12-05) against
// Crazy Seal's real code on the uncommitted working tree of chore/nextjs-security-patch: the View as
// route, getViewerState (what every /portal page loads), Forgot password (which can make a
// contractor's owner), the portal's quote reads, and the real admin sign-in (read fresh on every
// request since 2026-12-05). One browser, a fake database, a fake Supabase login.
// The first two tests replay paths on which rules broke before the fix of 2026-12-05 and assert the
// rules now. View as can make changes (ActsInView in the model), so the first also plays
// OnlyTheStarterActs.
// Run with: node --import ./register-portal.mjs --test view-as-portal.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { createFakeDb } from '../fake-supabase.mjs'

process.env.SUPABASE_SECRET_KEY = 'replay-only-secret'
delete process.env.PORTAL_SESSION_SECRET // the env backup login is off; staff sign in with Supabase

const { POST: viewAs } = await import('@/app/api/admin/view-as/route')
const { POST: exitView } = await import('@/app/api/admin/view-as/exit/route')
const { POST: forgot } = await import('@/app/api/pro/auth/forgot/route')
const { POST: setPassword } = await import('@/app/api/pro/auth/password/route')
const { getViewerState } = await import('@/lib/contractor/viewer')
const { accountAction, portalAction } = await import('@/lib/contractor/guard')
const { can } = await import('@/lib/contractor/roles')
const { getPortalQuote } = await import('@/lib/quotes/portal')
const { listContractorQuotes } = await import('@/lib/quotes/data')
const { adminCan, getPortalAdmin } = await import('@/lib/portal/admin/auth')
const { getRepRoster, repForAdmin } = await import('@/lib/portal/admin/reps')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')
const { VIEW_AS_COOKIE, VIEW_AS_MARK_COOKIE } = await import('@/lib/pro/view-as')
const { logActivity } = await import('@/lib/contractor/activity')
const { PREVIEW_COMPANY_ID } = await import('@/lib/contractor/provision')

// A is a Sales rep (the role that gets View as by default) for rep "Amber"; Kirk Roofing is Bob's.
const A = { id: 'staff-a', auth_user_id: 'auth-a', name: 'Amber Diaz', email: 'amber@crazyseal.com', role: 'sales_rep', is_active: true }
const KIRK = 'c0000000-0000-4000-8000-00000000000a'
const KIRK_EMAIL = 'office@kirkroofing.com'
const QUOTE = '9b2f3c1e-6a4d-4e8b-9c7a-1f2e3d4c5b6a'

function setup() {
  const db = createFakeDb({
    tables: {
      staff: [A],
      admin_role_permissions: [],
      sales_reps: [
        { id: 'rep-a', name: 'Amber', staff_email: A.email, monthly_goal: null, is_active: true },
        { id: 'rep-b', name: 'Bob', staff_email: 'bob@crazyseal.com', monthly_goal: null, is_active: true },
      ],
      pro_users: [{ id: 'pro-1', email: 'mike@mikesroofing.com', display_name: 'Mike Rivera', business_name: "Mike's Roofing", phone: null, shopify_customer_id: null, status_override: null, password_hash: 'x', created_at: '2026-01-01' }],
      pro_sessions: [],
      pro_magic_links: [],
      contractors: [
        { id: KIRK, slug: 'kirk-roofing', company: 'Kirk Roofing', first_name: 'Dale', goes_by: null, last_name: 'Kirk', email: KIRK_EMAIL, phone: '(555) 010-2000', is_listed: true, import_key: 'rv:office@kirkroofing.com:tx', rep_id: 'rep-b', shopify_customer_ids: [], unlinked_customer_ids: [], created_at: '2026-11-10' },
      ],
      contractor_members: [],
      contractor_activity: [],
      shopify_customers: [],
      admin_view_as_log: [],
      quotes: [{ id: QUOTE, contractor_id: KIRK, rep_id: 'rep-b', created_by_pro_user: null, status: 'open', total: '4200.00', lines: [], created_at: '2026-11-30' }],
      pro_signup_attempts: [],
    },
    unique: { pro_users: [['email']], contractor_members: [['pro_user_id']], pro_magic_links: [['token_hash']] },
  })
  globalThis.__cs = { db, mail: [] }
  globalThis.__vs = { jar: new Map(), staffUserId: null }
  clearAdminCache() // a fresh server
  return db
}

const form = (fields) => {
  const body = new FormData()
  for (const [k, v] of Object.entries(fields)) body.set(k, v)
  return body
}
// A same-site form post from the admin (Sec-Fetch-Site: same-origin), as the View as buttons send it.
const post = (route, path, fields) =>
  route(new Request(`https://crazyseal.com${path}`, { method: 'POST', body: form(fields), headers: { 'sec-fetch-site': 'same-origin' } }))
const openPortal = (contractorId) => post(viewAs, '/api/admin/view-as/', { contractor_id: contractorId })
const viewAccount = (proUserId) => post(viewAs, '/api/admin/view-as/', { pro_user_id: proUserId })
const signInA = () => {
  globalThis.__vs.staffUserId = A.auth_user_id
}

test('OnlyTheStarterSees and OnlyTheStarterActs hold: once A loses View as, the next request on any server refuses the view and its changes', async () => {
  const db = setup()
  // 1. A signs in; an admin page on this server reads A's staff row and the permission matrix.
  signInA()
  assert.equal((await getPortalAdmin())?.email, A.email)
  assert.equal(await adminCan('view_as'), true)
  // 2. A Developer unticks View as for Sales reps (saved from another server: only the database changes).
  db.tables.admin_role_permissions.push({ role: 'sales_rep', section: 'view_as', allowed: false })
  // 3. A presses View as on Mike, and the request lands on this server: refused, nothing cached.
  assert.equal((await viewAccount('pro-1')).status, 403)
  // 4-5. Nor does a portal page or a change go through.
  assert.equal((await getViewerState()).status, 'signed_out')
  assert.equal((await accountAction()).ok, false)
})

test('OnlyTheStarterSees holds for a view already open: losing View as ends it on the next page', async () => {
  const db = setup()
  signInA()
  assert.equal((await viewAccount('pro-1')).status, 303)
  assert.equal((await getViewerState()).viewer.user.id, 'pro-1')
  db.tables.admin_role_permissions.push({ role: 'sales_rep', section: 'view_as', allowed: false })
  assert.equal((await getViewerState()).status, 'signed_out', 'the next page load refuses it')
  assert.equal((await accountAction()).ok, false)
})

test('OpenPortalShowsTheContractor holds: after Forgot password on the contractor\'s email, Open portal still shows Kirk Roofing\'s portal', async () => {
  const db = setup()
  signInA()
  // A presses Open portal on Kirk Roofing, which has no owner account: the base view of its portal.
  assert.equal((await openPortal(KIRK)).status, 303)
  let state = await getViewerState()
  assert.equal(state.status, 'ok')
  assert.equal(state.viewer.contractor.id, KIRK)
  assert.equal(state.viewer.hasAccount, false, 'the base view')
  // Someone uses Forgot password with Kirk Roofing's email on record: an owner account, invited.
  const res = await forgot(Object.assign(new Request('https://crazyseal.com/api/pro/auth/forgot/', { method: 'POST', body: JSON.stringify({ email: KIRK_EMAIL }) }), { nextUrl: new URL('https://crazyseal.com/api/pro/auth/forgot/') }))
  assert.equal(res.status, 200)
  assert.deepEqual(db.tables.contractor_members.map((m) => [m.contractor_id, m.role, m.status]), [[KIRK, 'owner', 'invited']])
  // The open view's next page load: an invited owner hasn't taken the company, so still its base view.
  state = await getViewerState()
  assert.equal(state.status, 'ok')
  assert.equal(state.viewer.contractor.id, KIRK)
  assert.equal(state.viewer.hasAccount, false)
  // LookingChangesNothing: the view did not turn the invitation into a membership.
  assert.equal(db.tables.contractor_members[0].status, 'invited')
  // Once the owner signs in themselves (invited becomes active), the view shows the portal through them.
  db.tables.contractor_members[0].status = 'active'
  state = await getViewerState()
  assert.equal(state.status, 'ok')
  assert.equal(state.viewer.contractor.id, KIRK)
  assert.equal(state.viewer.role, 'owner')
  assert.equal(state.viewer.hasAccount, true)
})

test("By design (2026-12-05): a Sales rep can open another rep's contractor and read all its quotes", async () => {
  setup()
  signInA()
  // In the admin, this quote is Bob's: the quote page (admin/quotes/[id]) 404s for A.
  const me = repForAdmin(await getPortalAdmin(), await getRepRoster())
  assert.equal(me?.id, 'rep-a')
  assert.notEqual(me.id, 'rep-b', "Admin > Quotes doesn't show A this quote")
  // A presses Open portal on Kirk Roofing (Bob's): the route checks only View as.
  assert.equal((await openPortal(KIRK)).status, 303, 'BREAKS: the route lets a rep open any contractor')
  const { viewer } = await getViewerState()
  assert.equal(viewer.contractor.rep_id, 'rep-b')
  assert.ok(can(viewer.role, 'sales.view_all'), 'the view has the owner role')
  assert.equal((await getPortalQuote(viewer, QUOTE))?.rep_id, 'rep-b', "BREAKS: A reads Bob's quote")
  assert.deepEqual((await listContractorQuotes(KIRK, { createdBy: null })).map((q) => q.id), [QUOTE], 'and the quotes list')
})

test('By design (2026-12-05): the same from the View as page, through the owner\'s account (u cookie)', async () => {
  const db = setup()
  db.tables.pro_users.push({ id: 'pro-k', email: KIRK_EMAIL, display_name: 'Dale Kirk', business_name: 'Kirk Roofing', phone: null, shopify_customer_id: null, status_override: null, password_hash: 'x', created_at: '2026-11-20' })
  db.tables.contractor_members.push({ pro_user_id: 'pro-k', contractor_id: KIRK, role: 'owner', status: 'active', created_at: '2026-11-20' })
  signInA()
  assert.equal((await viewAccount('pro-k')).status, 303)
  const { viewer } = await getViewerState()
  assert.equal(viewer.contractor.id, KIRK)
  assert.equal((await getPortalQuote(viewer, QUOTE))?.id, QUOTE, "BREAKS: A reads Bob's quote")
})

test('holds: changes go through in a contractor view, as its owner, and Back to admin ends it', async () => {
  const db = setup()
  signInA()
  await openPortal(KIRK)
  const acted = await portalAction('brand.manage')
  assert.equal(acted.ok, true, 'View as can make changes (since 2026-12-05)')
  assert.equal(acted.viewer.contractor.id, KIRK)
  assert.equal(acted.viewer.role, 'owner')
  const res = await post(exitView, '/api/admin/view-as/exit/', { back: `/portal/admin/dealers/contractors/${KIRK}/` })
  assert.equal(res.status, 303)
  assert.equal(res.headers.get('location'), `https://crazyseal.com/portal/admin/dealers/contractors/${KIRK}/`)
  assert.ok(!globalThis.__vs.jar.has(VIEW_AS_COOKIE), 'the view cookie is gone')
  assert.deepEqual(db.tables.admin_view_as_log.map((r) => r.action), ['start', 'exit'], 'and the exit is logged')
  assert.equal((await getViewerState()).status, 'signed_out')
  assert.equal((await portalAction('brand.manage')).ok, false, 'no changes after Back to admin')
})

test('holds (fixed 2026-12-06): Back to admin returns to the page the view was opened from, never to a stand-in company\'s missing page', async () => {
  setup()
  signInA()
  // View as on Mike's login from a search on the Portal accounts page. Mike is on no team, so the portal
  // shows a stand-in company (PREVIEW_COMPANY_ID), which has no admin page.
  const opened = await viewAs(
    new Request('https://crazyseal.com/api/admin/view-as/', {
      method: 'POST',
      body: form({ pro_user_id: 'pro-1' }),
      headers: { 'sec-fetch-site': 'same-origin', referer: 'https://crazyseal.com/portal/admin/dealers/portal/?q=mike' },
    }),
  )
  assert.equal(opened.status, 303)
  assert.equal((await getViewerState()).viewer.contractor.id, PREVIEW_COMPANY_ID)
  // Before the fix the banner sent the stand-in's admin page, and Back to admin landed on a 404.
  const stand = `/portal/admin/dealers/contractors/${PREVIEW_COMPANY_ID}/`
  const back = await post(exitView, '/api/admin/view-as/exit/', { back: stand })
  assert.equal(back.headers.get('location'), 'https://crazyseal.com/portal/admin/dealers/portal/?q=mike', 'back where the view was opened, search kept')
  // A view that recorded no page (opened before the fix): a contractor page that doesn't exist is skipped.
  await viewAccount('pro-1')
  const fallback = await post(exitView, '/api/admin/view-as/exit/', { back: stand })
  assert.equal(fallback.headers.get('location'), 'https://crazyseal.com/portal/admin/dealers/view-as/', 'the View as list, not a 404')
  assert.ok(!globalThis.__vs.jar.has(VIEW_AS_COOKIE), 'the view cookie is gone')
})

test('holds (2026-12-06): each view has its own tab marker, so a portal tab can tell its view was replaced or ended', async () => {
  setup()
  signInA()
  const jar = globalThis.__vs.jar
  await viewAccount('pro-1')
  const first = jar.get(VIEW_AS_MARK_COOKIE)
  assert.ok(first, 'set when a view starts')
  assert.equal((await getViewerState()).viewer.viewAs.mark, first, 'and the page is drawn with it')
  await openPortal(KIRK)
  assert.ok(jar.get(VIEW_AS_MARK_COOKIE) && jar.get(VIEW_AS_MARK_COOKIE) !== first, 'a second View as replaces it')
  await post(exitView, '/api/admin/view-as/exit/', {})
  assert.ok(!jar.has(VIEW_AS_MARK_COOKIE), 'Back to admin removes it')
})

test('holds (fixed 2026-12-06): View as through a login on a team logs a Crazy Seal visit, and what staff change there is credited to them', async () => {
  const db = setup()
  db.tables.pro_users.push({ id: 'pro-k', email: KIRK_EMAIL, display_name: 'Dale Kirk', business_name: 'Kirk Roofing', phone: null, shopify_customer_id: null, status_override: null, password_hash: 'x', created_at: '2026-11-20' })
  db.tables.contractor_members.push({ pro_user_id: 'pro-k', contractor_id: KIRK, role: 'owner', status: 'active', created_at: '2026-11-20' })
  signInA()
  assert.equal((await viewAccount('pro-k')).status, 303)
  const visits = db.tables.contractor_activity.filter((r) => r.action === 'view_as')
  assert.deepEqual(
    visits.map((r) => [r.contractor_id, r.actor_name, r.actor_role]),
    [[KIRK, 'Amber (Crazy Seal)', 'crazy_seal']],
    'the same visit line as Open portal',
  )
  const acted = await portalAction('brand.manage')
  assert.equal(acted.ok, true)
  await logActivity(acted.viewer, { entity: 'team', action: 'update', summary: `${acted.viewer.firstName} invited Sam as Sales rep` })
  const line = db.tables.contractor_activity.at(-1)
  assert.deepEqual([line.actor_id, line.actor_name, line.actor_role, line.summary], [null, 'Amber (Crazy Seal)', 'crazy_seal', 'Amber invited Sam as Sales rep'])
  // Mike is on no team: his View as has no company to log a visit to.
  await viewAccount('pro-1')
  assert.equal(db.tables.contractor_activity.filter((r) => r.action === 'view_as').length, 1)
})

test('holds: in View as, staff can\'t set or change the viewed account\'s password', async () => {
  const db = setup()
  signInA()
  assert.equal((await viewAccount('pro-1')).status, 303)
  const before = db.tables.pro_users.find((u) => u.id === 'pro-1').password_hash ?? null
  const res = await setPassword(Object.assign(new Request('https://crazyseal.com/api/pro/auth/password/', { method: 'POST', body: JSON.stringify({ password: 'staff-chosen-pass', confirm: 'staff-chosen-pass' }) }), { nextUrl: new URL('https://crazyseal.com/api/pro/auth/password/') }))
  assert.equal(res.status, 403)
  assert.equal(db.tables.pro_users.find((u) => u.id === 'pro-1').password_hash ?? null, before)
})

// The staff View as of 2026-12-10 (StaffView in the model; staff-view-unguarded.cfg breaks
// OnlyTheStarterSees in 6 steps without the fix): A opens Kirk Roofing's portal and signs out, leaving
// the cookie; B, a Developer, signs in on the same browser and looks at the admin as A. getPortalAdmin
// then answers as A, which the contractor cookie names, so before the fix B saw A's view.
test('OnlyTheStarterSees holds: a Developer looking at the admin as a Sales rep sees no View as the rep left in the browser', async () => {
  const { endAdminSession } = await import('@/lib/portal/admin/auth')
  const { startStaffView } = await import('@/lib/portal/admin/staff-view-actions')
  const { POST: exitStaffView } = await import('@/app/api/admin/staff-view/exit/route')
  const { STAFF_VIEW_COOKIE, STAFF_VIEW_REFUSED } = await import('@/lib/portal/admin/staff-view-cookie')
  const db = setup()
  const A_ID = 'a0000000-0000-4000-8000-00000000000a'
  db.tables.staff[0].id = A_ID
  db.tables.staff.push({ id: 'b0000000-0000-4000-8000-00000000000b', auth_user_id: 'auth-b', name: 'Dana Dev', email: 'dana@crazyseal.com', role: 'developer', is_active: true })
  db.tables.admin_access_log = []
  // 1-2. A signs in and opens Kirk Roofing's portal.
  signInA()
  assert.equal((await openPortal(KIRK)).status, 303)
  assert.equal((await getViewerState()).viewer.contractor.id, KIRK)
  // 3. A signs out of the admin; the View as cookie stays in the browser.
  await endAdminSession()
  assert.ok(globalThis.__vs.jar.has(VIEW_AS_COOKIE))
  // 4-5. B, a Developer, signs in here and looks at the admin as A.
  globalThis.__vs.staffUserId = 'auth-b'
  const started = await startStaffView(A_ID).catch((err) => err)
  assert.match(String(started?.digest), /^NEXT_REDIRECT/, 'off to A’s start page')
  assert.ok(globalThis.__vs.jar.has(STAFF_VIEW_COOKIE))
  const asA = await getPortalAdmin()
  assert.equal(asA.email, A.email)
  assert.equal(asA.viewedBy.email, 'dana@crazyseal.com')
  // 6. A portal page loads: A's view doesn't show to B.
  assert.equal((await getViewerState()).status, 'signed_out')
  // And a change from the portal tab is refused: a server action stops before it acts.
  globalThis.__vs.headers = new Headers({ 'next-action': 'abc123' })
  const acted = await accountAction().catch((err) => err)
  assert.match(String(acted?.digest), new RegExp(`^NEXT_REDIRECT;[a-z]*;${STAFF_VIEW_REFUSED.replace(/[?]/g, '\\?')}`))
  // B presses Back to my view: still not B's view to see.
  globalThis.__vs.headers = undefined
  const ended = await exitStaffView(new Request('https://crazyseal.com/api/admin/staff-view/exit/', { method: 'POST', headers: { 'sec-fetch-site': 'same-origin' } }))
  assert.equal(ended.status, 303)
  assert.equal(globalThis.__vs.jar.has(STAFF_VIEW_COOKIE), false)
  assert.equal((await getViewerState()).status, 'signed_out')
  assert.deepEqual(db.tables.admin_access_log.map((l) => [l.action, l.actor_email, l.target_email]), [
    ['staff_view', 'dana@crazyseal.com', A.email],
    ['staff_view_end', 'dana@crazyseal.com', A.email],
  ])
})

test('holds (2026-12-08): Open portal can start on one of the contractor\'s portal pages, and only on a portal page', async () => {
  const db = setup()
  signInA()
  // The contractor record's Pipeline panel opens a job or a quote in their portal: Open portal with `next`.
  const job = `/portal/projects/${QUOTE}/`
  const toJob = await post(viewAs, '/api/admin/view-as/', { contractor_id: KIRK, next: job })
  assert.equal(toJob.status, 303)
  assert.equal(toJob.headers.get('location'), `https://crazyseal.com${job}`)
  assert.equal((await getViewerState()).viewer.contractor.id, KIRK, 'the same view as Open portal: Kirk Roofing, as its owner')
  assert.deepEqual(db.tables.admin_view_as_log.map((r) => r.action), ['start'], 'logged like any other view')
  // Anything that isn't a contractor portal page on this site opens the portal's dashboard instead.
  for (const next of ['https://evil.example/portal/', '//evil.example/portal/', '/portal/admin/users/', '/portal/../portal/admin/', '/portal/%2e%2e/portal/admin/users/', '/portal/%2E%2E/%2e%2e/api/admin/x', '/portal/./admin/', '/pro/login/', 'javascript:alert(1)']) {
    const res = await post(viewAs, '/api/admin/view-as/', { contractor_id: KIRK, next })
    assert.equal(res.headers.get('location'), 'https://crazyseal.com/portal/', `ignored: ${next}`)
  }
  // Without View as, `next` changes nothing: the route still refuses.
  db.tables.admin_role_permissions.push({ role: 'sales_rep', section: 'view_as', allowed: false })
  clearAdminCache()
  const refused = await post(viewAs, '/api/admin/view-as/', { contractor_id: KIRK, next: job })
  assert.equal(refused.status, 403)
})

test('holds (2026-12-08): a pipeline link while the same admin views the same contractor opens it in that view, with no new view, log line or visit', async () => {
  const db = setup()
  signInA()
  const jar = globalThis.__vs.jar
  const job = `/portal/projects/${QUOTE}/`
  await post(viewAs, '/api/admin/view-as/', { contractor_id: KIRK, next: '/portal/pipeline/' })
  const mark = jar.get(VIEW_AS_MARK_COOKIE)
  const again = await post(viewAs, '/api/admin/view-as/', { contractor_id: KIRK, next: job })
  assert.equal(again.headers.get('location'), `https://crazyseal.com${job}`)
  assert.equal(jar.get(VIEW_AS_MARK_COOKIE), mark, 'the same view: tabs already open stay usable')
  assert.deepEqual(db.tables.admin_view_as_log.map((r) => r.action), ['start'], 'no end-and-start pair')
  assert.equal(db.tables.contractor_activity.filter((r) => r.action === 'view_as').length, 1, 'one visit line in their Activity, not one per click')
  // Plain Open portal (no page) still starts a fresh view, as before. (Its marker comes from the cookie, so
  // within the same second it can match the last one; the log shows the new view.)
  await openPortal(KIRK)
  assert.deepEqual(db.tables.admin_view_as_log.map((r) => r.action), ['start', 'exit', 'start'])
  // A view of someone else (here Mike's login) isn't reused for Kirk Roofing's page.
  await viewAccount('pro-1')
  await post(viewAs, '/api/admin/view-as/', { contractor_id: KIRK, next: job })
  assert.deepEqual(db.tables.admin_view_as_log.map((r) => r.action).slice(-3), ['start', 'exit', 'start'], 'Mike\'s view ended, a view of Kirk Roofing started')
  assert.equal((await getViewerState()).viewer.contractor.id, KIRK)
})
