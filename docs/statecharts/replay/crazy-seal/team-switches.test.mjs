// The contractor's mini admin and the Team member tier, against Crazy Seal's real code: real
// sign-ins (Pro Hub sessions in fake browsers), getViewerState and the portal guards, the Team
// page's and staff's server actions, invites and accepting them, turning access off and on, View
// as by staff, the hidden automatic companies, the simple portal / View all choice, and the reads
// that scope what a Team member sees. A fake database with the team guards of 050 (db-guards.mjs).
//
// What a Team member can see and do is their switches (contractor_members.access, 066). Every test
// here checks it on the server: the page guards (requirePortal / requireAccount), the server
// actions (portalAction / accountAction and team-actions' own checks), the routes, and the lookups
// a direct address or a forged id would reach. The static side (every page's guard, every menu,
// the whole matrix) is tests/security/team-access.test.mjs.
// Run with: node --import ./contractor-team.register.mjs --test team-switches.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'

process.env.SUPABASE_SECRET_KEY = 'replay-only-secret'

const { asBrowser, currentBrowser, createTeamDb } = await import('./contractor-team.fakes.mjs')
const { getViewerState } = await import('@/lib/contractor/viewer')
const { requirePortal, requireAccount, portalAction, accountAction } = await import('@/lib/contractor/guard')
const team = await import('@/lib/contractor/team-actions')
const staff = await import('@/lib/portal/admin/contractor-portal-actions')
const { acceptInvitation } = await import('@/lib/contractor/invitation-actions')
const { startViewAs } = await import('@/lib/pro/view-as')
const { createSession } = await import('@/lib/pro/auth')
const { SESSION_COOKIE } = await import('@/lib/pro/config')
const { can, capabilitiesOf, CAPABILITIES, normalizeAccess } = await import('@/lib/contractor/roles')
const { setPortalView } = await import('@/lib/contractor/portal-view-actions')
const { getPortalView, PORTAL_VIEW_COOKIE, VIEW_AS_PORTAL_VIEW_COOKIE } = await import('@/lib/contractor/portal-view')
const { listActivity, withoutAmounts } = await import('@/lib/contractor/activity')
const { saveCustomer } = await import('@/lib/contractor/customer-actions')
const { createProject, updateProject } = await import('@/lib/contractor/project-actions')
const { startMediaUpload } = await import('@/lib/contractor/media-actions')
const { saveBrand } = await import('@/lib/contractor/brand-actions')
const { saveDeficiency, saveEstimate, saveFacility, savePlanItem, deleteEstimate, finishRoofDocumentUpload, updateRoofDocument } = await import('@/lib/contractor/roof-actions')
const { linkOrderToProject } = await import('@/lib/contractor/order-actions')
const { createPortalQuote, placePortalOrder, savePortalProposal } = await import('@/lib/quotes/portal-actions')
const { quotableProjects, projectNamesFor, getPortalQuote, proposalPrefill } = await import('@/lib/quotes/portal')
const { customerOptions, getCustomer } = await import('@/lib/contractor/customers')
const { getProjectDetail, getProjectRow, listProjects } = await import('@/lib/contractor/projects')
const { listCheckoutQuotes, projectOptionsFor, withVisibleProjects } = await import('@/lib/contractor/orders')
const { documentForWrite, getRoofRecord, loadRoofWorkspace } = await import('@/lib/contractor/roofs')
const { viewerProject } = await import('@/lib/contractor/warranties')
const { POST: registerWarranty } = await import('@/app/api/portal/warranty/register/route')
const { POST: claimWarranty } = await import('@/app/api/portal/warranty/claim/route')
const { POST: uploadLogo } = await import('@/app/api/portal/brand/logo/route')
const { GET: proOrders } = await import('@/app/api/pro/orders/route')
const { GET: proDashboard } = await import('@/app/api/pro/dashboard/route')

const M = 'c0000000-0000-4000-8000-000000000001'
const AUTO = 'c0000000-0000-4000-8000-0000000000a1'
const OLI = 'a0000000-0000-4000-8000-000000000001' // owner
const ADA = 'a0000000-0000-4000-8000-000000000002' // admin
const MIA = 'a0000000-0000-4000-8000-000000000003' // Team member: warranties
const MAX = 'a0000000-0000-4000-8000-000000000004' // Team member: quotes and jobs
const RAY = 'a0000000-0000-4000-8000-000000000005' // the old Sales rep role
const DEE = 'a0000000-0000-4000-8000-000000000006' // Team member whose access is off
const IVY = 'a0000000-0000-4000-8000-000000000007' // Team member, invited, not joined
const ZED = 'a0000000-0000-4000-8000-000000000008' // owns only his automatic company
const P_OLI = 'b0000000-0000-4000-8000-000000000001' // Oli's job
const P_MAX = 'b0000000-0000-4000-8000-000000000002' // Max's job
const C_OLI = 'd0000000-0000-4000-8000-000000000001' // Oli's customer
const Q_OLI = 'e0000000-0000-4000-8000-000000000001' // Oli's quote, on his job
const STAFF = { email: 'amber@crazyseal.com', name: 'Amber Ortiz', role: 'admin', via: 'staff' }

const account = (id, email, name, extra = {}) => ({
  id, email, display_name: name, business_name: null, phone: null, shopify_customer_id: null, status_override: null,
  password_hash: 'set', password_set_at: '2026-11-01T00:00:00Z', last_login_at: '2026-11-20T00:00:00Z', last_magic_link_at: null, invited_at: null, created_at: '2026-11-01T00:00:00Z', ...extra,
})
const contractor = (id, email, company, extra = {}) => ({
  id, slug: company.toLowerCase().replace(/\W+/g, '-'), segment: 'rv', company, first_name: null, goes_by: null, last_name: null,
  email, phone: null, is_listed: true, import_key: null, theme: 'seal', shopify_customer_ids: [], unlinked_customer_ids: [],
  source: 'admin', created_at: '2026-11-01T00:00:00Z', pricing_tier_id: null, rep_id: null, payment_terms: 'card', ...extra,
})
let n = 0
const seat = (id, contractorId, role, status, access = null) => {
  const at = `2026-11-01T00:00:${String(++n % 60).padStart(2, '0')}Z`
  return { pro_user_id: id, contractor_id: contractorId, role, status, title: null, invited_by: null, created_at: at, updated_at: at, accepted_at: status === 'active' ? at : null, access }
}

/** Marsh RV Roofing's team, every kind of member, one job and customer each for Oli and Max, and Zed with his own automatic company. */
function world() {
  const db = createTeamDb({
    pro_users: [
      account(OLI, 'oli@marshrv.com', 'Oli Marsh'),
      account(ADA, 'ada@marshrv.com', 'Ada Lane'),
      account(MIA, 'mia@marshrv.com', 'Mia Cole'),
      account(MAX, 'max@marshrv.com', 'Max Bell'),
      account(RAY, 'ray@marshrv.com', 'Ray Diaz'),
      account(DEE, 'dee@marshrv.com', 'Dee Hart'),
      account(IVY, 'ivy@marshrv.com', 'Ivy Park', { password_hash: null, password_set_at: null }),
      account(ZED, 'zed@zedroofs.com', 'Zed Ford'),
    ],
    contractors: [contractor(M, 'office@marshrv.com', 'Marsh RV Roofing'), contractor(AUTO, 'zed@zedroofs.com', 'Own company', { is_listed: false, import_key: `auto:${ZED}` })],
    contractor_members: [
      seat(OLI, M, 'owner', 'active'),
      seat(ADA, M, 'admin', 'active'),
      seat(MIA, M, 'member', 'active', ['warranties']),
      seat(MAX, M, 'member', 'active', ['quotes', 'pipeline']),
      seat(RAY, M, 'sales_rep', 'active'),
      // Her access was turned off after she had joined (accepted_at, 050).
      { ...seat(DEE, M, 'member', 'disabled', ['quotes']), accepted_at: '2026-11-02T00:00:00Z' },
      seat(IVY, M, 'member', 'invited', ['warranties']),
      seat(ZED, AUTO, 'owner', 'active'),
    ],
    contractor_projects: [
      { id: P_OLI, contractor_id: M, name: 'Smith RV roof', stage: 'won', customer_id: C_OLI, assigned_to: OLI, created_by: OLI, ops_lead_id: null, site: { city: 'Knoxville', state: 'TN' }, updated_at: '2026-11-10T00:00:00Z' },
      { id: P_MAX, contractor_id: M, name: 'Bell barn', stage: 'lead', customer_id: null, assigned_to: MAX, created_by: MAX, ops_lead_id: null, site: null, updated_at: '2026-11-11T00:00:00Z' },
    ],
    contractor_customers: [{ id: C_OLI, contractor_id: M, name: 'Pat Smith', contact_name: 'Pat Smith', email: 'pat@example.com', phone: '555-0100', city: 'Knoxville', state: 'TN', assigned_to: OLI, created_by: OLI }],
    quotes: [{ id: Q_OLI, contractor_id: M, number: 'Q-1001', name: 'Smith RV roof', status: 'open', total: 1200, project_id: P_OLI, created_by_pro_user: OLI, ship_to: null, proposal: null, inputs: {}, expires_at: '2099-01-01T00:00:00Z', created_at: '2026-11-12T00:00:00Z' }],
    contractor_activity: [],
    contractor_member_removals: [],
    pro_sessions: [],
  })
  // PostgREST's not(column, 'in', '(a,b)'), which the quote builder's job list uses.
  const from = db.from
  db.from = (table) => {
    const q = from(table)
    const not = q.not?.bind(q)
    q.not = (k, op, v) => {
      if (op !== 'in') return not(k, op, v)
      const set = String(v).replace(/[()]/g, '').split(',')
      q.filters.push((r) => !set.includes(String(r[k])))
      return q
    }
    return q
  }
  globalThis.__ct = { db, jar: new Map(), admin: STAFF, mail: [] }
  return db
}

/** A browser signed in as this account, from an emailed link (a trusted session). */
async function signIn(id) {
  return new Map([[SESSION_COOKIE, await createSession(id, { via: 'link' })]])
}

/** Opening a page whose guard asks for `cap`: true, 'notFound', or where it redirects. */
async function opens(jar, cap, { account: forAccount = false } = {}) {
  try {
    await asBrowser(jar, () => (forAccount ? requireAccount(cap) : requirePortal(cap)))
    return true
  } catch (e) {
    if (e?.redirectedTo) return `redirect ${e.redirectedTo}`
    if (String(e?.digest ?? '').includes('404')) return 'notFound'
    throw e
  }
}

const ALL_CAPS = [...new Set(Object.values(CAPABILITIES).flat())].sort()
const seatOf = (db, id) => db.tables.contractor_members.find((m) => m.pro_user_id === id) ?? null
const rows = (db, table) => db.tables[table]?.length ?? 0

/** Plays migration 066 not being applied: no access column to read or write, and the role check refuses 'member'. */
function before066(db) {
  db.hooks.before.push(({ table, op, query }) => {
    if (table !== 'contractor_members') return
    const err = (code, message) => Object.assign(query, { failWith: { code, message } })
    if (op === 'select' && /\baccess\b/.test(String(query.columns ?? ''))) err('42703', 'column contractor_members.access does not exist')
    const payload = [query.payload ?? []].flat()
    if ((op === 'insert' || op === 'update') && payload.some((r) => r && 'access' in r)) err('PGRST204', "Could not find the 'access' column of 'contractor_members'")
    if ((op === 'insert' || op === 'update') && payload.some((r) => r?.role === 'member')) err('23514', 'new row for relation "contractor_members" violates check constraint "contractor_members_role_check"')
  })
  db.hooks.before.push(({ table, op, query }) => {
    if (table !== 'pro_users' || op !== 'update') return
    if ([query.payload ?? []].flat().some((r) => r && 'portal_view' in r)) Object.assign(query, { failWith: { code: 'PGRST204', message: "Could not find the 'portal_view' column of 'pro_users'" } })
  })
}

// ---------------------------------------------------------------------------------------------
// Each person against every capability: pages (requirePortal / requireAccount) and writes (portalAction)

test('each role and each set of switches opens exactly its pages and makes exactly its changes, nothing above', async () => {
  const db = world()
  const expected = {
    [OLI]: ALL_CAPS,
    [ADA]: ALL_CAPS,
    // Spelled out, not computed: what the owner switched on, and nothing else.
    [MIA]: ['dashboard.view', 'resources.view', 'training.view', 'warranties.edit', 'warranties.view'],
    [MAX]: ['catalog.view', 'dashboard.view', 'prices.view', 'projects.edit', 'projects.view', 'quotes.create', 'quotes.view', 'resources.view', 'training.view'],
    [RAY]: [...CAPABILITIES.sales_rep].sort(),
  }
  for (const [id, caps] of Object.entries(expected)) {
    const jar = await signIn(id)
    const state = await asBrowser(jar, () => getViewerState())
    assert.equal(state.status, 'ok', id)
    assert.deepEqual([...capabilitiesOf(state.viewer)].sort(), [...caps].sort(), `${id}: what the server thinks they can do`)
    for (const cap of ALL_CAPS) {
      const allowed = caps.includes(cap)
      assert.equal(await opens(jar, cap), allowed ? true : 'notFound', `${id} page needing ${cap}`)
      const g = await asBrowser(jar, () => portalAction(cap))
      assert.equal(g.ok, allowed, `${id} write needing ${cap}`)
      if (!g.ok) assert.match(g.error, /don’t have access/)
    }
  }
  assert.deepEqual(seatOf(db, MAX).access, ['quotes', 'pipeline'], 'reading never rewrites the row')
})

test('the server reads a Team member\'s switches from their row each time: a change counts from their next request', async () => {
  const db = world()
  const mia = await signIn(MIA)
  assert.equal(await opens(mia, 'quotes.view'), 'notFound')
  seatOf(db, MIA).access = ['quotes']
  assert.equal(await opens(mia, 'quotes.view'), true)
  assert.equal(await opens(mia, 'catalog.view'), true, 'quotes brings See prices')
  assert.equal(await opens(mia, 'warranties.view', { account: true }), 'notFound', 'warranties are off now')
  // Switches this code doesn't know, or a row that isn't a list, give nothing.
  seatOf(db, MIA).access = ['team', 'brand', 'everything']
  for (const cap of ['team.view', 'team.manage', 'brand.manage', 'activity.view', 'quotes.view']) assert.equal(await opens(mia, cap), 'notFound', cap)
  seatOf(db, MIA).access = 'quotes'
  assert.equal(await opens(mia, 'quotes.view'), 'notFound')
})

test('server actions refuse a Team member everything their switches don\'t cover, and write nothing', async () => {
  const db = world()
  const mia = await signIn(MIA) // warranties only
  const before = JSON.stringify(db.tables)
  const fd = new FormData()
  fd.set('name', 'Forged')
  const attempts = {
    saveCustomer: () => saveCustomer(null, fd),
    createProject: () => createProject(null, fd),
    startMediaUpload: () => startMediaUpload({ projectId: P_OLI, stage: 'before', fileName: 'a.jpg', mime: 'image/jpeg', bytes: 10 }),
    saveBrand: () => saveBrand({}),
    saveFacility: () => saveFacility(null, fd),
    createPortalQuote: () => createPortalQuote({ inputs: {} }),
    placePortalOrder: () => placePortalOrder(Q_OLI),
    savePortalProposal: () => savePortalProposal(Q_OLI, {}),
    linkOrderToProject: () => linkOrderToProject('gid://shopify/Order/1', P_OLI),
    inviteTeamMember: () => team.inviteTeamMember({ email: 'new@marshrv.com', name: '', role: 'member', access: ['quotes'] }),
    setOwnSwitches: () => team.setTeamMemberSwitches(MIA, ['quotes', 'orders', 'everyone']),
    setOthersSwitches: () => team.setTeamMemberSwitches(MAX, ['orders']),
    changeTeamRole: () => team.changeTeamRole(MIA, 'admin'),
    setTeamAccess: () => team.setTeamAccess(MAX, false),
    cancelTeamInvite: () => team.cancelTeamInvite(IVY),
    removeTeamMember: () => team.removeTeamMember(MAX),
  }
  for (const [name, run] of Object.entries(attempts)) {
    const r = await asBrowser(mia, run)
    assert.equal(r.ok, false, name)
    assert.match(r.error, /don’t have access/, name)
  }
  assert.equal(JSON.stringify(db.tables), before, 'nothing changed')
})

test('routes refuse a Team member without the switch: warranty registration and claim, and the logo upload', async () => {
  world()
  const max = await signIn(MAX) // quotes and jobs, no warranties
  const post = (route, path, body) =>
    route(new Request(`https://crazyseal.com${path}`, { method: 'POST', headers: { origin: 'https://crazyseal.com', 'content-type': 'application/json' }, body: JSON.stringify(body) }))
  for (const [route, path] of [[registerWarranty, '/api/portal/warranty/register/'], [claimWarranty, '/api/portal/warranty/claim/']]) {
    const res = await asBrowser(max, () => post(route, path, { name: 'x' }))
    assert.equal(res.status, 403, path)
    assert.match((await res.json()).error, /don’t have access/)
  }
  const mia = await signIn(MIA)
  const logo = await asBrowser(mia, () => uploadLogo(new Request('https://crazyseal.com/api/portal/brand/logo/', { method: 'POST', headers: { origin: 'https://crazyseal.com' }, body: new FormData() })))
  assert.ok(logo.status >= 400, 'no brand for a Team member')
})

// ---------------------------------------------------------------------------------------------
// What a Team member's switches scope: jobs, customers, quotes, reached by a list, a link or an id

test('without Jobs, a Team member reaches no job: not in quote pickers, names, warranty pickers, links or by id', async () => {
  world()
  const mia = await signIn(MIA) // warranties only
  const v = (await asBrowser(mia, () => getViewerState())).viewer
  assert.deepEqual(await asBrowser(mia, () => quotableProjects(v)), [])
  assert.equal((await asBrowser(mia, () => projectNamesFor(v, [P_OLI]))).size, 0)
  assert.deepEqual(await asBrowser(mia, () => projectOptionsFor(v)), [], 'the warranty form lists no jobs')
  assert.equal(await asBrowser(mia, () => viewerProject(v, P_OLI)), null, 'a warranty can\'t be filed against a job by its id')
  assert.equal(await asBrowser(mia, () => getProjectRow(v, P_OLI)), null)
  assert.deepEqual(withVisibleProjects([{ projects: [{ id: P_OLI, name: 'Smith RV roof' }] }], []), [{ projects: [] }], 'an order names no job')
  assert.equal(await asBrowser(mia, () => getPortalQuote(v, Q_OLI)), null, 'no quotes')
})

test('without See everyone\'s work, a Team member reaches only their own jobs and quotes', async () => {
  world()
  const max = await signIn(MAX) // quotes and jobs, only his own
  const v = (await asBrowser(max, () => getViewerState())).viewer
  assert.deepEqual((await asBrowser(max, () => quotableProjects(v))).map((p) => p.id), [P_MAX])
  assert.deepEqual((await asBrowser(max, () => projectOptionsFor(v))).map((p) => p.id), [P_MAX])
  assert.equal(await asBrowser(max, () => getProjectRow(v, P_OLI)), null, 'Oli\'s job, by its address')
  assert.ok(await asBrowser(max, () => getProjectRow(v, P_MAX)))
  assert.equal(await asBrowser(max, () => getPortalQuote(v, Q_OLI)), null, 'Oli\'s quote, by its address')
  assert.equal(await asBrowser(max, () => viewerProject(v, P_OLI)), null)
})

test('without Customers, a Team member with Jobs can\'t list, open or pick customers, and a proposal doesn\'t fill in theirs', async () => {
  const db = world()
  seatOf(db, MAX).access = ['quotes', 'pipeline', 'everyone']
  const max = await signIn(MAX)
  const v = (await asBrowser(max, () => getViewerState())).viewer
  assert.deepEqual(await asBrowser(max, () => customerOptions(v)), [])
  assert.equal(await asBrowser(max, () => getCustomer(v, C_OLI)), null)
  const prefill = await asBrowser(max, () => proposalPrefill(v, { project_id: P_OLI, ship_to: null }))
  assert.equal(prefill.customerEmail, null, 'no customer email from the job')
  assert.equal(prefill.customerName, null)
  // With Customers too, the same proposal starts from the job's customer.
  seatOf(db, MAX).access = ['quotes', 'pipeline', 'customers', 'everyone']
  const v2 = (await asBrowser(max, () => getViewerState())).viewer
  assert.equal((await asBrowser(max, () => proposalPrefill(v2, { project_id: P_OLI, ship_to: null }))).customerEmail, 'pat@example.com')
})

test('ordering without Jobs can\'t link an order to a job', async () => {
  const db = world()
  seatOf(db, MIA).access = ['orders', 'everyone']
  const mia = await signIn(MIA)
  const r = await asBrowser(mia, () => linkOrderToProject('gid://shopify/Order/1', P_OLI))
  assert.equal(r.ok, false)
  assert.match(r.error, /access to jobs/)
  assert.equal(rows(db, 'contractor_project_orders'), 0)
})

// ---------------------------------------------------------------------------------------------
// The mini admin: invites, switches, access, removal

test('an owner invites a Team member with switches; they accept and get exactly those', async () => {
  const db = world()
  const oli = await signIn(OLI)
  const r = await asBrowser(oli, () => team.inviteTeamMember({ email: 'nia@marshrv.com', name: 'Nia Reyes', role: 'member', access: ['orders', 'bogus'] }))
  assert.equal(r.ok, true, r.error)
  const nia = db.tables.pro_users.find((u) => u.email === 'nia@marshrv.com')
  assert.deepEqual({ role: seatOf(db, nia.id).role, status: seatOf(db, nia.id).status, access: seatOf(db, nia.id).access }, { role: 'member', status: 'invited', access: ['quotes', 'orders', 'prices'] })
  const mail = globalThis.__ct.mail.at(-1)
  assert.equal(mail.args[0].to, 'nia@marshrv.com')
  assert.match(mail.args[0].html, /Team member/)
  assert.match(mail.args[0].html, /You can: Build and save quotes, Order from Crazy Seal, See prices/)
  const logged = db.tables.contractor_activity.at(-1)
  assert.match(logged.summary, /invited Nia Reyes as Team member \(Build and save quotes, Order from Crazy Seal, See prices\)/)
  assert.deepEqual(logged.changes, { access: [null, ['quotes', 'orders', 'prices']] })

  // Not on the team until they accept: their invite shows what they'll get.
  const niaJar = await signIn(nia.id)
  const pending = await asBrowser(niaJar, () => getViewerState())
  assert.equal(pending.status, 'personal')
  assert.deepEqual(pending.invitation.access, ['quotes', 'orders', 'prices'])
  assert.equal(await opens(niaJar, 'orders.view'), 'redirect /portal/', 'company pages wait for Accept')
  await asBrowser(niaJar, () => acceptInvitation()).catch((e) => assert.equal(e.redirectedTo, '/portal/'))
  const joined = await asBrowser(niaJar, () => getViewerState())
  assert.equal(joined.status, 'ok')
  assert.deepEqual(joined.viewer.access, ['quotes', 'orders', 'prices'])
  assert.equal(await opens(niaJar, 'orders.view', { account: true }), true)
  assert.equal(await opens(niaJar, 'quotes.view'), true, 'ordering starts from My quotes')
  assert.equal(await opens(niaJar, 'warranties.view', { account: true }), 'notFound')
})

test('only Owner, Admin and Team member can be given; admins can\'t make owners; the old roles are refused, by staff too', async () => {
  const db = world()
  const ada = await signIn(ADA)
  for (const role of ['owner', 'sales_rep', 'sales_manager', 'operations', 'nonsense']) {
    const r = await asBrowser(ada, () => team.inviteTeamMember({ email: `x-${role}@marshrv.com`, name: '', role }))
    assert.equal(r.ok, false, role)
    assert.match(r.error, /can’t give that role/)
    const c = await asBrowser(ada, () => team.changeTeamRole(MAX, role))
    assert.equal(c.ok, false, `change to ${role}`)
  }
  for (const role of ['sales_rep', 'operations']) {
    assert.equal((await staff.addContractorPerson(M, { email: `s-${role}@marshrv.com`, name: '', role })).ok, false, `staff ${role}`)
    assert.equal((await staff.setContractorMemberRole(M, MAX, role)).ok, false, `staff change to ${role}`)
  }
  assert.equal(db.tables.pro_users.filter((u) => /^(x|s)-/.test(u.email)).length, 0, 'no account made for a refused invite')
  assert.equal((await asBrowser(ada, () => team.inviteTeamMember({ email: 'tess@marshrv.com', name: '', role: 'admin' }))).ok, true)
})

test('switches: owners and admins change them, saved with what they need, logged before and after; never on an owner or admin', async () => {
  const db = world()
  const ada = await signIn(ADA)
  const r = await asBrowser(ada, () => team.setTeamMemberSwitches(MIA, ['quotes', 'warranties', 'junk']))
  assert.equal(r.ok, true, r.error)
  assert.deepEqual(seatOf(db, MIA).access, ['quotes', 'warranties', 'prices'])
  const line = db.tables.contractor_activity.at(-1)
  assert.match(line.summary, /changed what Mia Cole can do: turned on Build and save quotes, See prices/)
  assert.deepEqual(line.changes, { access: [['warranties'], ['quotes', 'warranties', 'prices']] })
  assert.equal(line.actor_id, ADA)
  // The same switches again: no change, no line.
  const lines = rows(db, 'contractor_activity')
  assert.equal((await asBrowser(ada, () => team.setTeamMemberSwitches(MIA, ['quotes', 'warranties', 'prices']))).message, 'No change')
  assert.equal(rows(db, 'contractor_activity'), lines)
  // Owners, admins and the old roles have no switches.
  const oli = await signIn(OLI)
  for (const id of [ADA, RAY]) {
    const s = await asBrowser(oli, () => team.setTeamMemberSwitches(id, ['quotes']))
    assert.equal(s.ok, false, id)
    assert.match(s.error, /Only a Team member has switches/)
  }
  // Admins never change an owner.
  assert.match((await asBrowser(ada, () => team.changeTeamRole(OLI, 'member'))).error, /Only an owner can change an owner/)
})

test('switches race a role change: the switches never land on someone who just became an admin', async () => {
  const db = world()
  const oli = await signIn(OLI)
  const ada = await signIn(ADA)
  let release
  const gate = new Promise((r) => (release = r))
  let reached
  const arrived = new Promise((r) => (reached = r))
  let armed = true
  db.hooks.before.push(async ({ table, op, query }) => {
    if (armed && table === 'contractor_members' && op === 'update' && query.payload && 'access' in query.payload && !('role' in query.payload)) {
      armed = false
      reached()
      await gate
    }
  })
  const switches = asBrowser(ada, () => team.setTeamMemberSwitches(MIA, ['orders']))
  await arrived
  assert.equal((await asBrowser(oli, () => team.changeTeamRole(MIA, 'admin'))).ok, true)
  release()
  const r = await switches
  assert.equal(r.ok, false)
  assert.match(r.error, /role changed meanwhile/)
  assert.deepEqual({ role: seatOf(db, MIA).role, access: seatOf(db, MIA).access }, { role: 'admin', access: null }, 'an admin, with no switches left over')
})

test('moving between roles: to Team member starts from what the old role fully had; to admin clears the switches', async () => {
  const db = world()
  const oli = await signIn(OLI)
  assert.equal((await asBrowser(oli, () => team.changeTeamRole(RAY, 'member'))).ok, true)
  assert.deepEqual({ role: seatOf(db, RAY).role, access: seatOf(db, RAY).access }, { role: 'member', access: ['quotes', 'pipeline', 'customers', 'prices'] })
  const ray = await signIn(RAY)
  const v = (await asBrowser(ray, () => getViewerState())).viewer
  for (const c of capabilitiesOf(v)) assert.ok(CAPABILITIES.sales_rep.includes(c), `gained ${c}`)
  assert.equal((await asBrowser(oli, () => team.changeTeamRole(MAX, 'admin'))).ok, true)
  assert.equal(seatOf(db, MAX).access, null)
})

test('cancelling an invite: they\'re off the team, the link no longer joins them, and their email can\'t claim the company', async () => {
  const db = world()
  const oli = await signIn(OLI)
  const r = await asBrowser(oli, () => team.cancelTeamInvite(IVY))
  assert.equal(r.ok, true, r.error)
  assert.equal(seatOf(db, IVY), null)
  assert.ok(db.tables.contractor_member_removals.some((x) => x.pro_user_id === IVY && x.contractor_id === M))
  assert.match(db.tables.contractor_activity.at(-1).summary, /cancelled Ivy Park’s invite/)
  // Ivy opens the old email's link afterwards: there's nothing to accept.
  const ivy = await signIn(IVY)
  const accept = await asBrowser(ivy, () => acceptInvitation()).catch((e) => ({ redirected: e.redirectedTo }))
  assert.equal(accept.ok, false)
  assert.notEqual(seatOf(db, IVY)?.contractor_id, M)
  // Only an invite can be cancelled: someone who joined is removed instead.
  assert.match((await asBrowser(oli, () => team.cancelTeamInvite(MAX))).error, /already joined/)
})

test('cancelling an invite while they accept: whoever lands first wins, and someone who joined is never removed by a cancel', async () => {
  const db = world()
  const oli = await signIn(OLI)
  const ivy = await signIn(IVY)
  let release
  const gate = new Promise((r) => (release = r))
  let reached
  const arrived = new Promise((r) => (reached = r))
  let armed = true
  db.hooks.before.push(async ({ table, op }) => {
    if (armed && table === 'contractor_members' && op === 'delete') {
      armed = false
      reached()
      await gate
    }
  })
  const cancel = asBrowser(oli, () => team.cancelTeamInvite(IVY))
  await arrived
  await asBrowser(ivy, () => acceptInvitation()).catch((e) => assert.equal(e.redirectedTo, '/portal/'))
  release()
  const r = await cancel
  assert.equal(r.ok, false)
  assert.match(r.error, /just joined/)
  assert.deepEqual({ status: seatOf(db, IVY).status, access: seatOf(db, IVY).access }, { status: 'active', access: ['warranties'] })
})

test('resending a Team member\'s invite emails their switches again', async () => {
  world()
  const oli = await signIn(OLI)
  const r = await asBrowser(oli, () => team.resendTeamInvite(IVY))
  assert.equal(r.ok, true, r.error)
  const mail = globalThis.__ct.mail.at(-1)
  assert.equal(mail.args[0].to, 'ivy@marshrv.com')
  assert.match(mail.args[0].html, /You can: Warranties\./)
})

test('a member whose access is off gets only their own account; turned back on, their switches are as they were', async () => {
  const db = world()
  const dee = await signIn(DEE)
  const state = await asBrowser(dee, () => getViewerState())
  assert.equal(state.status, 'personal')
  assert.equal(state.disabled, true)
  assert.equal(await opens(dee, 'quotes.view'), 'redirect /portal/')
  assert.equal((await asBrowser(dee, () => portalAction('quotes.create'))).ok, false)
  const filing = await asBrowser(dee, () => accountAction('warranties.edit'))
  assert.equal(filing.ok, false)
  assert.match(filing.error, /turned off your portal access/)
  const oli = await signIn(OLI)
  assert.equal((await asBrowser(oli, () => team.setTeamAccess(DEE, true))).ok, true)
  assert.equal(seatOf(db, DEE).status, 'active', 'she had accepted before')
  assert.equal(await opens(dee, 'quotes.view'), true)
  assert.equal(await opens(dee, 'warranties.view', { account: true }), 'notFound')
})

test('the last owner can\'t remove, turn off or demote themselves, or be demoted to Team member by anyone', async () => {
  const db = world()
  const oli = await signIn(OLI)
  for (const run of [() => team.changeTeamRole(OLI, 'member'), () => team.setTeamAccess(OLI, false), () => team.removeTeamMember(OLI), () => team.setTeamMemberSwitches(OLI, [])]) {
    const r = await asBrowser(oli, run)
    assert.equal(r.ok, false)
    assert.match(r.error, /can’t change your own access/)
  }
  for (const run of [() => staff.setContractorMemberRole(M, OLI, 'member'), () => staff.setContractorMemberAccess(M, OLI, 'off'), () => staff.removeContractorMember(M, OLI)]) {
    const r = await run()
    assert.equal(r.ok, false)
    assert.match(r.error, /only active owner/)
  }
  assert.deepEqual({ role: seatOf(db, OLI).role, status: seatOf(db, OLI).status }, { role: 'owner', status: 'active' })
  // With a second owner, Oli can make Ada an owner and then be made a Team member by her.
  assert.equal((await asBrowser(oli, () => team.changeTeamRole(ADA, 'owner'))).ok, true)
  const ada = await signIn(ADA)
  assert.equal((await asBrowser(ada, () => team.changeTeamRole(OLI, 'member'))).ok, true)
  assert.deepEqual({ role: seatOf(db, OLI).role, access: seatOf(db, OLI).access }, { role: 'member', access: ['quotes', 'warranties', 'prices'] })
  assert.equal(await opens(oli, 'team.view'), 'notFound', 'a Team member now: no team page')
})

test('staff change a Team member\'s switches from the admin, logged as Crazy Seal', async () => {
  const db = world()
  const r = await staff.setContractorMemberSwitches(M, MIA, ['warranties', 'pipeline'])
  assert.equal(r.ok, true, r.error)
  assert.deepEqual(seatOf(db, MIA).access, ['warranties', 'pipeline'])
  const line = db.tables.contractor_activity.at(-1)
  assert.equal(line.actor_role, 'crazy_seal')
  assert.match(line.summary, /from Crazy Seal changed what Mia Cole can do/)
  assert.equal((await staff.addContractorPerson(M, { email: 'cy@marshrv.com', name: 'Cy', role: 'member', access: ['quotes'] })).ok, true)
  assert.deepEqual(db.tables.contractor_members.find((m) => m.pro_user_id === db.tables.pro_users.find((u) => u.email === 'cy@marshrv.com').id).access, ['quotes', 'prices'])
})

test('before migration 066: a Team member can\'t be added (no account is made), owners and admins still can', async () => {
  const db = world()
  before066(db)
  const oli = await signIn(OLI)
  const r = await asBrowser(oli, () => team.inviteTeamMember({ email: 'early@marshrv.com', name: '', role: 'member', access: ['quotes'] }))
  assert.equal(r.ok, false)
  assert.match(r.error, /once Crazy Seal finishes an update/)
  assert.equal(db.tables.pro_users.some((u) => u.email === 'early@marshrv.com'), false, 'no account for an invite that can\'t land')
  assert.match((await asBrowser(oli, () => team.changeTeamRole(RAY, 'member'))).error, /once Crazy Seal finishes an update/)
  assert.equal(seatOf(db, RAY).role, 'sales_rep', 'still their old role')
  assert.equal((await asBrowser(oli, () => team.inviteTeamMember({ email: 'boss@marshrv.com', name: '', role: 'admin' }))).ok, true)
})

// ---------------------------------------------------------------------------------------------
// View as, by staff, of each role

test('View as of each person shows exactly what they can do, never more; and of the company, its owner', async () => {
  const db = world()
  for (const [id, can_, cannot] of [
    [MIA, ['warranties.view', 'warranties.edit'], ['quotes.view', 'projects.view', 'team.view', 'orders.view']],
    [MAX, ['quotes.create', 'projects.edit', 'catalog.view'], ['customers.view', 'warranties.view', 'team.manage', 'sales.view_all']],
    [RAY, ['quotes.view', 'customers.edit'], ['orders.view', 'warranties.view', 'team.view']],
    [ADA, ['team.manage', 'brand.manage'], []],
    [DEE, ['quotes.view'], ['warranties.view']], // access off: View as still shows the company, with her switches
    [IVY, ['warranties.view'], ['quotes.view']], // only invited: the view shows the company she'd join
  ]) {
    globalThis.__ct.jar = new Map()
    await startViewAs(STAFF, { proUserId: id })
    const state = await getViewerState()
    assert.equal(state.status, 'ok', id)
    assert.equal(state.viewer.viewAs?.adminName, 'Amber Ortiz')
    for (const cap of can_) assert.equal(await opens(globalThis.__ct.jar, cap, { account: cap.startsWith('warranties') || cap.startsWith('orders') }), true, `${id} ${cap}`)
    for (const cap of cannot) {
      assert.equal(await opens(globalThis.__ct.jar, cap, { account: cap.startsWith('warranties') || cap.startsWith('orders') }), 'notFound', `${id} ${cap}`)
      assert.equal((await portalAction(cap)).ok, false, `${id} write ${cap}`)
    }
  }
  globalThis.__ct.jar = new Map()
  await startViewAs(STAFF, { contractorId: M })
  const company = await getViewerState()
  assert.equal(company.viewer.proUserId, OLI)
  assert.equal(company.viewer.role, 'owner')
  assert.equal(seatOf(db, DEE).status, 'disabled', 'opening a view changed nothing')
  assert.equal(seatOf(db, IVY).status, 'invited')
})

test('in View as, staff change a Team member\'s switches as the owner would, and the line says Crazy Seal', async () => {
  const db = world()
  globalThis.__ct.jar = new Map()
  await startViewAs(STAFF, { contractorId: M })
  const r = await team.setTeamMemberSwitches(MIA, ['warranties', 'orders'])
  assert.equal(r.ok, true, r.error)
  const line = db.tables.contractor_activity.at(-1)
  assert.equal(line.actor_role, 'crazy_seal')
  assert.equal(line.actor_name, 'Amber (Crazy Seal)')
})

// ---------------------------------------------------------------------------------------------
// The hidden automatic companies

test('an account with only its automatic company is its owner; invited as a Team member, it joins with its switches', async () => {
  const db = world()
  const zed = await signIn(ZED)
  const own = await asBrowser(zed, () => getViewerState())
  assert.deepEqual({ company: own.viewer.contractor.id, role: own.viewer.role }, { company: AUTO, role: 'owner' })
  assert.equal(await asBrowser(zed, () => getPortalView(own.viewer, AUTO)), 'simple', 'simple by default there too')
  const oli = await signIn(OLI)
  assert.equal((await asBrowser(oli, () => team.inviteTeamMember({ email: 'zed@zedroofs.com', name: '', role: 'member', access: ['warranties'] }))).ok, true)
  assert.deepEqual({ company: seatOf(db, ZED).contractor_id, role: seatOf(db, ZED).role, status: seatOf(db, ZED).status }, { company: M, role: 'member', status: 'invited' }, 'his empty company let go of him')
  await asBrowser(zed, () => acceptInvitation()).catch((e) => assert.equal(e.redirectedTo, '/portal/'))
  const joined = await asBrowser(zed, () => getViewerState())
  assert.deepEqual({ company: joined.viewer.contractor.id, role: joined.viewer.role, access: joined.viewer.access }, { company: M, role: 'member', access: ['warranties'] })
  assert.equal(await opens(zed, 'quotes.view'), 'notFound')
})

// ---------------------------------------------------------------------------------------------
// The simple portal and View all

test('everyone starts simple; View all is remembered on the person\'s account and follows them to another browser', async () => {
  const db = world()
  const oli = await signIn(OLI)
  const v = () => asBrowser(oli, async () => getPortalView((await getViewerState()).viewer, M))
  assert.equal(await v(), 'simple')
  assert.deepEqual(await asBrowser(oli, () => setPortalView('full')), { ok: true })
  assert.equal(db.tables.pro_users.find((u) => u.id === OLI).portal_view, 'full')
  assert.equal(await v(), 'full')
  const laptop = await signIn(OLI)
  assert.equal(await asBrowser(laptop, async () => getPortalView((await getViewerState()).viewer, M)), 'full', 'his phone too')
  // Max on the same computer as Oli starts from his own choice.
  oli.set(SESSION_COOKIE, (await signIn(MAX)).get(SESSION_COOKIE))
  assert.equal(await asBrowser(oli, async () => getPortalView((await getViewerState()).viewer, M)), 'simple')
  assert.equal((await asBrowser(oli, () => setPortalView('everything'))).ok, false, 'only simple or full')
})

test('before migration 066, View all is remembered in the browser for that account only', async () => {
  const db = world()
  before066(db)
  const oli = await signIn(OLI)
  assert.deepEqual(await asBrowser(oli, () => setPortalView('full')), { ok: true })
  assert.equal(db.tables.pro_users.find((u) => u.id === OLI).portal_view, undefined)
  assert.equal(oli.get(PORTAL_VIEW_COOKIE), `${OLI}|full`)
  assert.equal(await asBrowser(oli, async () => getPortalView((await getViewerState()).viewer, M)), 'full')
  oli.set(SESSION_COOKIE, (await signIn(MAX)).get(SESSION_COOKIE))
  assert.equal(await asBrowser(oli, async () => getPortalView((await getViewerState()).viewer, M)), 'simple', 'not for the next person')
})

test('in View as, staff see the person\'s own choice, and switching is remembered only in staff\'s browser, for that view', async () => {
  const db = world()
  db.tables.pro_users.find((u) => u.id === OLI).portal_view = 'full'
  globalThis.__ct.jar = new Map()
  await startViewAs(STAFF, { contractorId: M })
  const view = async () => getPortalView((await getViewerState()).viewer, M)
  assert.equal(await view(), 'full', 'what Oli sees')
  assert.deepEqual(await setPortalView('simple'), { ok: true })
  assert.equal(await view(), 'simple')
  assert.equal(db.tables.pro_users.find((u) => u.id === OLI).portal_view, 'full', 'Oli\'s own choice is untouched')
  assert.ok(globalThis.__ct.jar.get(VIEW_AS_PORTAL_VIEW_COOKIE))
  // A new view (opened from another admin page, so it's a different view even in the same second) starts again from Oli's own choice.
  await startViewAs(STAFF, { contractorId: M }, '/portal/admin/dealers/contractors/')
  assert.equal(await view(), 'full')
})

// ---------------------------------------------------------------------------------------------
// Who did what

test('each person\'s activity can be listed on its own, for the Team page\'s "What they did"', async () => {
  const db = world()
  const oli = await signIn(OLI)
  const ada = await signIn(ADA)
  await asBrowser(oli, () => team.setTeamMemberSwitches(MIA, ['orders']))
  await asBrowser(ada, () => team.setTeamMemberSwitches(MAX, ['quotes']))
  const byAda = await listActivity(M, { actorId: ADA })
  assert.equal(byAda.length, 1)
  assert.match(byAda[0].summary, /Max Bell/)
  assert.equal((await listActivity(M, { entity: 'team' })).length, rows(db, 'contractor_activity'))
})

test('normalizeAccess is what every write saves, whatever a client sends', () => {
  assert.deepEqual(normalizeAccess(['everyone', 'quotes', 'quotes']), ['quotes', 'prices', 'everyone'])
  assert.equal(can({ role: 'member', access: ['everyone'] }, 'sales.view_all'), true)
})

// ---------------------------------------------------------------------------------------------
// The review's findings (2026-12-08)

test('Place order follows the quote page\'s rule: without See everyone\'s work, only your own quotes, even by id', async () => {
  const db = world()
  seatOf(db, MAX).access = ['orders']
  const max = await signIn(MAX)
  const r = await asBrowser(max, () => placePortalOrder(Q_OLI))
  assert.equal(r.ok, false)
  assert.equal(r.error, 'Quote not found.')
  // With See everyone's work the same quote is his to order: it gets past the lookup to the quote's own checks.
  seatOf(db, MAX).access = ['orders', 'everyone']
  const again = await asBrowser(max, () => placePortalOrder(Q_OLI))
  assert.notEqual(again.error, 'Quote not found.')
})

test('quotes at checkout on Orders follow the same rule', async () => {
  const db = world()
  db.tables.quotes.push({ ...db.tables.quotes[0], id: 'e0000000-0000-4000-8000-000000000009', number: 'Q-1009', status: 'checkout', invoice_url: 'https://pay.example/x', checkout_at: '2026-12-01T00:00:00Z' })
  assert.deepEqual((await listCheckoutQuotes(M, { createdBy: MAX })).map((q) => q.number), [])
  assert.deepEqual((await listCheckoutQuotes(M, { createdBy: OLI })).map((q) => q.number), ['Q-1009'])
  assert.deepEqual((await listCheckoutQuotes(M)).map((q) => q.number), ['Q-1009'])
})

test('a roof shows no job, and no Crazy Seal price for a linked quote, to someone who can\'t open them', async () => {
  const db = world()
  const FAC = 'f0000000-0000-4000-8000-000000000001'
  const ROOF = 'f0000000-0000-4000-8000-000000000002'
  db.tables.roof_facilities = [{ id: FAC, contractor_id: M, customer_id: C_OLI, name: 'Smith barn', assigned_to: OLI, created_by: OLI, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z' }]
  db.tables.roof_assets = [{ id: ROOF, contractor_id: M, facility_id: FAC, project_id: P_OLI, name: 'Main roof', assigned_to: OLI, created_by: OLI, warranty_registration_id: null, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z' }]
  db.tables.roof_estimates = [{ id: 'f0000000-0000-4000-8000-000000000003', contractor_id: M, roof_asset_id: ROOF, quote_id: Q_OLI, scenario: 'restore', amount: 9000, status: 'draft', deficiency_ids: [], created_at: '2026-11-02T00:00:00Z', updated_at: '2026-11-02T00:00:00Z' }]
  seatOf(db, MIA).access = ['customers', 'everyone', 'prices'] // roofs and amounts, but no Jobs and no Quotes
  const mia = await signIn(MIA)
  const v = (await asBrowser(mia, () => getViewerState())).viewer
  const record = await asBrowser(mia, () => getRoofRecord(v, ROOF))
  assert.equal(record.ready, true)
  assert.equal(record.data.project, null, 'no job name, stage or size')
  const quote = record.data.workspace.estimates[0].quote
  assert.deepEqual({ number: quote.number, total: quote.total, visible: quote.visible }, { number: 'Linked quote', total: null, visible: false })
  // Documents: one filed under the roof (it names the job) and one filed only under the job.
  const doc = (id, extra) => ({ id, contractor_id: M, title: id, kind: 'report', url: 'https://media.crazyseal.com/x.pdf', mime: 'application/pdf', bytes: 1, uploaded_by: OLI, created_by: OLI, assigned_to: OLI, created_at: '2026-11-03T00:00:00Z', roof_asset_id: null, facility_id: null, project_id: null, ...extra })
  db.tables.roof_documents = [doc('d0000000-0000-4000-8000-0000000000d1', { roof_asset_id: ROOF, project_id: P_OLI }), doc('d0000000-0000-4000-8000-0000000000d2', { project_id: P_OLI })]
  const docs = await asBrowser(mia, () => loadRoofWorkspace(v, { documents: true }))
  assert.deepEqual(docs.data.documents.map((d) => [d.id, d.project_name]), [['d0000000-0000-4000-8000-0000000000d1', null]], 'the job-only document is the job\'s; the roof\'s names no job')
  assert.equal(await asBrowser(mia, () => documentForWrite(v, 'd0000000-0000-4000-8000-0000000000d2')), null, 'nor can it be changed by its id')
  // The owner sees both.
  const oli = await signIn(OLI)
  const ov = (await asBrowser(oli, () => getViewerState())).viewer
  const own = await asBrowser(oli, () => getRoofRecord(ov, ROOF))
  assert.equal(own.data.project.name, 'Smith RV roof')
  assert.deepEqual({ number: own.data.workspace.estimates[0].quote.number, total: own.data.workspace.estimates[0].quote.total }, { number: 'Q-1001', total: 1200 })
  const ownDocs = await asBrowser(oli, () => loadRoofWorkspace(ov, { documents: true }))
  assert.deepEqual(ownDocs.data.documents.map((d) => d.project_name).sort(), ['Smith RV roof', 'Smith RV roof'])
  assert.ok(await asBrowser(oli, () => documentForWrite(ov, 'd0000000-0000-4000-8000-0000000000d2')))
})

test('a change decided on someone\'s old role never lands after their role changed: an admin can\'t touch someone just made an owner', async () => {
  for (const change of [(id) => team.changeTeamRole(id, 'member'), (id) => team.setTeamAccess(id, false), (id) => team.removeTeamMember(id)]) {
    const db = world()
    const oli = await signIn(OLI)
    const ada = await signIn(ADA)
    let release
    const gate = new Promise((r) => (release = r))
    let reached
    const arrived = new Promise((r) => (reached = r))
    let armed = true
    db.hooks.before.push(async ({ table, op }) => {
      if (armed && table === 'contractor_members' && (op === 'update' || op === 'delete') && currentBrowser() === ada) {
        armed = false
        reached()
        await gate
      }
    })
    const byAda = asBrowser(ada, () => change(RAY))
    await arrived
    assert.equal((await asBrowser(oli, () => team.changeTeamRole(RAY, 'owner'))).ok, true)
    release()
    const r = await byAda
    assert.equal(r.ok, false)
    assert.match(r.error, /changed meanwhile|role just changed/)
    assert.deepEqual({ role: seatOf(db, RAY).role, status: seatOf(db, RAY).status }, { role: 'owner', status: 'active' }, 'Ray is an owner, untouched')
  }
})

test('moving someone to Team member logs the switches they start with', async () => {
  const db = world()
  const oli = await signIn(OLI)
  assert.equal((await asBrowser(oli, () => team.changeTeamRole(RAY, 'member'))).ok, true)
  const line = db.tables.contractor_activity.at(-1)
  assert.match(line.summary, /made Ray Diaz Team member \(Build and save quotes, Jobs and pipeline, Customers, See prices\)/)
  assert.deepEqual(line.changes, { role: ['sales_rep', 'member'], access: [[], ['quotes', 'pipeline', 'customers', 'prices']] })
})

// ---------------------------------------------------------------------------------------------
// See prices: without it, no dollar amount reaches a Team member (the owner's word, 2026-12-09)

test('without See prices a Team member sees no dollar amount: job values, roof estimates, plans, problem costs, value changes', async () => {
  const db = world()
  const FAC = 'f0000000-0000-4000-8000-000000000001'
  const ROOF = 'f0000000-0000-4000-8000-000000000002'
  const DEF = 'f0000000-0000-4000-8000-000000000004'
  Object.assign(db.tables.contractor_projects.find((p) => p.id === P_OLI), { value: 25000 })
  db.tables.roof_facilities = [{ id: FAC, contractor_id: M, customer_id: C_OLI, name: 'Smith barn', assigned_to: OLI, created_by: OLI, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z' }]
  db.tables.roof_assets = [{ id: ROOF, contractor_id: M, facility_id: FAC, project_id: P_OLI, name: 'Main roof', assigned_to: OLI, created_by: OLI, warranty_registration_id: null, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z' }]
  db.tables.roof_deficiencies = [{ id: DEF, contractor_id: M, roof_asset_id: ROOF, inspection_id: null, title: 'Open seam', location: 'NE corner', severity: 'medium', status: 'open', est_cost: 500, notes: null, created_at: '2026-11-02T00:00:00Z', updated_at: '2026-11-02T00:00:00Z' }]
  db.tables.roof_estimates = [{ id: 'f0000000-0000-4000-8000-000000000003', contractor_id: M, roof_asset_id: ROOF, number: 'E-1', quote_id: null, scenario: 'restore', amount: 9000, status: 'draft', deficiency_ids: [], created_at: '2026-11-02T00:00:00Z', updated_at: '2026-11-02T00:00:00Z' }]
  db.tables.roof_plans = [{ id: 'f0000000-0000-4000-8000-000000000005', contractor_id: M, roof_asset_id: ROOF, year: 2027, action: 'Restore', est_cost: 12000, status: 'proposed', notes: null, created_at: '2026-11-02T00:00:00Z' }]
  db.tables.contractor_activity.push(
    { id: 1, at: '2026-11-03T00:00:00Z', contractor_id: M, actor_id: OLI, actor_name: 'Oli Marsh', actor_role: 'owner', entity: 'projects', entity_id: P_OLI, action: 'update', summary: 'Updated “Smith RV roof”', changes: { value: [20000, 25000], name: ['Smith roof', 'Smith RV roof'] } },
    { id: 2, at: '2026-11-03T00:00:01Z', contractor_id: M, actor_id: OLI, actor_name: 'Oli Marsh', actor_role: 'owner', entity: 'roofs', entity_id: ROOF, action: 'update', summary: 'Updated “Open seam” on Main roof', changes: { est_cost: [400, 500] } },
  )
  // Mia: jobs, customers and roofs, everyone's, but not See prices.
  seatOf(db, MIA).access = ['pipeline', 'customers', 'everyone']
  const mia = await signIn(MIA)
  const v = (await asBrowser(mia, () => getViewerState())).viewer
  assert.equal(can(v, 'prices.view'), false)

  // Jobs: the value never leaves the server.
  assert.deepEqual((await asBrowser(mia, () => listProjects(v))).map((p) => p.value), [0, 0])
  const detail = await asBrowser(mia, () => getProjectDetail(v, P_OLI))
  assert.equal(detail.project.value, 0)
  assert.equal(detail.quotes, null, 'no quote totals either (no Quotes)')
  assert.equal(detail.orders, null)
  const valueLine = detail.activity.find((a) => a.id === 1)
  assert.deepEqual(valueLine.changes, { name: ['Smith roof', 'Smith RV roof'] }, 'the line keeps its other changes, without the amounts')

  // Saving the job (her form has no Value box; a forged one is ignored) keeps the value.
  const form = (fields) => {
    const fd = new FormData()
    for (const [k, val] of Object.entries(fields)) fd.set(k, val)
    return fd
  }
  const edit = { id: P_OLI, name: 'Smith RV roof, north', assigned_to: OLI, customer_id: C_OLI, value: '1' }
  assert.equal((await asBrowser(mia, () => updateProject(null, form(edit)))).ok, true)
  const saved = db.tables.contractor_projects.find((p) => p.id === P_OLI)
  assert.equal(saved.name, 'Smith RV roof, north')
  assert.equal(saved.value, 25000, 'her save kept the value')
  assert.ok(!('value' in (db.tables.contractor_activity.at(-1).changes ?? {})), 'and logged no value change')

  // Roofs: no estimates or plans at all, no problem costs, no cost changes in the roof's activity.
  const ws = await asBrowser(mia, () => loadRoofWorkspace(v, { estimates: true, plans: true, deficiencies: true }))
  assert.deepEqual([ws.data.estimates.length, ws.data.plans.length], [0, 0])
  assert.equal(ws.data.deficiencies[0].est_cost, null)
  const record = await asBrowser(mia, () => getRoofRecord(v, ROOF))
  assert.deepEqual([record.data.workspace.estimates.length, record.data.workspace.plans.length, record.data.workspace.deficiencies[0].est_cost], [0, 0, null])
  assert.equal(record.data.activity.find((a) => a.summary.startsWith('Updated “Open seam”'))?.changes ?? null, null, 'the cost change shows as a line with no amounts')

  // Editing a problem keeps its cost; estimates and plans can't be changed at all.
  const def = { id: DEF, title: 'Open seam, worse', location: 'NE corner', severity: 'high', status: 'open', est_cost: '1' }
  assert.equal((await asBrowser(mia, () => saveDeficiency(null, form(def)))).ok, true)
  const problem = db.tables.roof_deficiencies[0]
  assert.deepEqual([problem.title, problem.est_cost], ['Open seam, worse', 500])
  for (const [name, action, fields] of [
    ['saveEstimate', saveEstimate, { roof_id: ROOF, scenario: 'repair', amount: '1' }],
    ['deleteEstimate', deleteEstimate, { id: 'f0000000-0000-4000-8000-000000000003' }],
    ['savePlanItem', savePlanItem, { roof_id: ROOF, year: '2028', action: 'Repair', est_cost: '1' }],
  ]) {
    const r = await asBrowser(mia, () => action(null, form(fields)))
    assert.equal(r.ok, false, `${name} is refused`)
    assert.match(r.error, /don’t have access/)
  }
  assert.deepEqual([db.tables.roof_estimates.length, db.tables.roof_estimates[0].amount, db.tables.roof_plans.length], [1, 9000, 1], 'nothing changed')

  // With See prices switched on, she sees them all; the owner always does.
  seatOf(db, MIA).access = ['pipeline', 'customers', 'everyone', 'prices']
  const v2 = (await asBrowser(mia, () => getViewerState())).viewer
  assert.equal((await asBrowser(mia, () => getProjectDetail(v2, P_OLI))).project.value, 25000)
  const ws2 = await asBrowser(mia, () => loadRoofWorkspace(v2, { estimates: true, plans: true, deficiencies: true }))
  assert.deepEqual([ws2.data.estimates[0].amount, ws2.data.plans[0].est_cost, ws2.data.deficiencies[0].est_cost], [9000, 12000, 500])
  const oli = await signIn(OLI)
  const ov = (await asBrowser(oli, () => getViewerState())).viewer
  assert.equal((await asBrowser(oli, () => getProjectDetail(ov, P_OLI))).activity.find((a) => a.id === 1).changes.value[1], 25000)
})

test('without See prices: no invoices, no amounts in activity text, and the old Pro Hub order routes refuse', async () => {
  const db = world()
  const FAC = 'f0000000-0000-4000-8000-000000000001'
  const ROOF = 'f0000000-0000-4000-8000-000000000002'
  const INV = 'd0000000-0000-4000-8000-0000000000e1'
  const REP = 'd0000000-0000-4000-8000-0000000000e2'
  db.tables.roof_facilities = [{ id: FAC, contractor_id: M, customer_id: C_OLI, name: 'Smith barn', assigned_to: OLI, created_by: OLI, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z' }]
  db.tables.roof_assets = [{ id: ROOF, contractor_id: M, facility_id: FAC, project_id: null, name: 'Main roof', assigned_to: OLI, created_by: OLI, warranty_registration_id: null, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z' }]
  const doc = (id, kind) => ({ id, contractor_id: M, title: id, kind, url: 'https://media.crazyseal.com/x.pdf', mime: 'application/pdf', bytes: 1, uploaded_by: OLI, created_by: OLI, assigned_to: OLI, created_at: '2026-11-03T00:00:00Z', roof_asset_id: ROOF, facility_id: null, project_id: null })
  db.tables.roof_documents = [doc(INV, 'Invoice'), doc(REP, 'Inspection report')]
  seatOf(db, MIA).access = ['customers', 'everyone'] // roofs, everyone's, no prices
  const mia = await signIn(MIA)
  const v = (await asBrowser(mia, () => getViewerState())).viewer

  // Invoices: not listed, not opened or changed by id, not filed, and nothing relabelled as one.
  const ws = await asBrowser(mia, () => loadRoofWorkspace(v, { documents: true }))
  assert.deepEqual(ws.data.documents.map((d) => d.id), [REP])
  assert.equal(await asBrowser(mia, () => documentForWrite(v, INV)), null)
  const form = (fields) => {
    const fd = new FormData()
    for (const [k, val] of Object.entries(fields)) fd.set(k, val)
    return fd
  }
  const relabel = await asBrowser(mia, () => updateRoofDocument(null, form({ id: REP, title: 'Report', kind: 'Invoice', roof_id: ROOF })))
  assert.equal(relabel.ok, false)
  assert.match(relabel.error, /Invoices take See prices/)
  const upload = await asBrowser(mia, () => finishRoofDocumentUpload({ key: `user-uploads/roof-docs/${M}/x.pdf`, fileName: 'invoice.pdf', title: 'Invoice', kind: 'Invoice', roofId: ROOF }))
  assert.equal(upload.ok, false, 'filing an invoice is refused')
  assert.match(upload.error, /Invoices take See prices/)
  assert.deepEqual(db.tables.roof_documents.map((d) => d.kind), ['Invoice', 'Inspection report'], 'nothing changed')
  // With See prices she sees the invoice.
  seatOf(db, MIA).access = ['customers', 'everyone', 'prices']
  const v2 = (await asBrowser(mia, () => getViewerState())).viewer
  assert.deepEqual((await asBrowser(mia, () => loadRoofWorkspace(v2, { documents: true }))).data.documents.map((d) => d.id).sort(), [INV, REP].sort())
  assert.ok(await asBrowser(mia, () => documentForWrite(v2, INV)))

  // Activity text: an amount written into a summary is hidden too (quote lines carry their total).
  const line = { id: 9, at: '2026-11-03T00:00:00Z', contractor_id: M, actor_id: OLI, actor_name: 'Oli Marsh', actor_role: 'owner', entity: 'quotes', entity_id: Q_OLI, action: 'update', summary: 'Oli Marsh ordered Q-1001 on terms ($1,200.00)', changes: { total: [1000, 1200], status: ['open', 'ordered'] } }
  assert.deepEqual(withoutAmounts(v, [line])[0], { ...line, summary: 'Oli Marsh ordered Q-1001 on terms ($…)', changes: { status: ['open', 'ordered'] } })
  assert.deepEqual(withoutAmounts(v2, [line])[0], line, 'with See prices, unchanged')
  assert.deepEqual(withoutAmounts({ role: 'sales_rep' }, [line])[0], line, 'old roles always saw amounts')
  const notes = { ...line, entity: 'roofs', summary: 'Updated the 2027 restore plan for Main roof', changes: { notes: ['', 'Budget approved at $18,000'], status: ['proposed', 'approved'] } }
  assert.deepEqual(withoutAmounts(v, [notes])[0].changes, { notes: ['', 'Budget approved at $…'], status: ['proposed', 'approved'] }, 'an amount typed into free text too')

  // The old Pro Hub routes: an account on a team needs Orders for order totals, as on the portal's Orders page.
  seatOf(db, MIA).access = ['customers', 'everyone']
  const dee = await signIn(DEE) // her company turned her access off: like the Orders page, she still sees her own orders
  for (const [name, route] of [['/api/pro/orders', proOrders], ['/api/pro/dashboard', proDashboard]]) {
    assert.equal((await asBrowser(mia, () => route())).status, 403, name)
    assert.equal((await asBrowser(dee, () => route())).status, 200, `${name}, access off`)
  }
})
