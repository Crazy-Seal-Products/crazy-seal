// View as's "New contractor demo" (src/lib/contractor/demo.ts, src/app/api/admin/view-as/demo/route.ts),
// against Crazy Seal's real code: staff press the button (the real route, View as and getViewerState),
// get a brand-new contractor's portal, and every press deletes the last demo with everything done in
// it and starts over with new ids. Nothing leaves a demo (invites, orders, warranties, support), demos
// stay out of the admin lists, and nothing that isn't a demo is ever deleted.
//
// The fake database doesn't run Postgres's foreign keys, so the cascades the reset relies on (a
// company's rows go with it, a login's sessions and chats go with it) are played by a hook here.
// scripts/test-migrations.mjs checks those cascades on a real Postgres, with every migration.
// Run with: node --import ./contractor-team.register.mjs --test demo.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'

process.env.SUPABASE_SECRET_KEY = 'replay-only-secret'

const { asBrowser, createTeamDb } = await import('./contractor-team.fakes.mjs')
const { POST: pressDemo } = await import('@/app/api/admin/view-as/demo/route')
const demo = await import('@/lib/contractor/demo')
const { getViewerState } = await import('@/lib/contractor/viewer')
const { getPortalView } = await import('@/lib/contractor/portal-view')
const team = await import('@/lib/contractor/team-actions')
const { createProject } = await import('@/lib/contractor/project-actions')
const { placePortalOrder, deletePortalQuote } = await import('@/lib/quotes/portal-actions')
const { emailStaff } = await import('@/lib/quotes/emails')
const { PORTAL_THEME_COOKIE } = await import('@/lib/contractor/theme')
const { inviteMember } = await import('@/lib/contractor/invite')
const { createCheckout } = await import('@/lib/quotes/checkout')
const { requestHandoff } = await import('@/lib/quotes/handoff')
const { createTicket } = await import('@/lib/support/tickets')
const { listAdminContractors } = await import('@/lib/contractors/data')
const { proUsers } = await import('@/lib/portal/admin/dealers')
const { listAdminQuotes } = await import('@/lib/quotes/data')
const { POST: registerWarranty } = await import('@/app/api/portal/warranty/register/route')
const { POST: supportMessage } = await import('@/app/api/pro/support/route')

const M = 'c0000000-0000-4000-8000-000000000001'
const OLI = 'a0000000-0000-4000-8000-000000000001'
const Q_OLI = 'e0000000-0000-4000-8000-000000000001'
const AMBER = { email: 'amber@crazyseal.com', name: 'Amber Ortiz', role: 'sales_rep', via: 'staff' }
const BO = { email: 'bo@crazyseal.com', name: 'Bo Reyes', role: 'sales_rep', via: 'staff' }

// What ON DELETE CASCADE does in Postgres (027, 032, 033, 037, 019 and 013's foreign keys).
const BY_COMPANY = ['contractor_members', 'contractor_projects', 'contractor_customers', 'contractor_activity', 'roof_facilities', 'roof_assets', 'contractor_member_removals']
const BY_LOGIN = ['pro_sessions', 'ai_conversations', 'contractor_members']

function world() {
  const db = createTeamDb({
    pro_users: [{ id: OLI, email: 'oli@marshrv.com', display_name: 'Oli Marsh', business_name: null, phone: null, shopify_customer_id: null, status_override: null, password_hash: 'set', password_set_at: '2026-11-01T00:00:00Z', last_login_at: '2026-11-20T00:00:00Z', last_magic_link_at: null, invited_at: null, created_at: '2026-11-01T00:00:00Z' }],
    contractors: [{ id: M, slug: 'marsh-rv', segment: 'rv', company: 'Marsh RV Roofing', email: 'office@marshrv.com', is_listed: true, import_key: null, theme: 'seal', shopify_customer_ids: [], unlinked_customer_ids: [], source: 'admin', created_at: '2026-11-01T00:00:00Z', pricing_tier_id: null, rep_id: null, payment_terms: 'card' }],
    contractor_members: [{ pro_user_id: OLI, contractor_id: M, role: 'owner', status: 'active', title: null, invited_by: null, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', accepted_at: '2026-11-01T00:00:00Z', access: null }],
    contractor_projects: [{ id: 'b0000000-0000-4000-8000-000000000001', contractor_id: M, name: 'Smith RV roof', stage: 'won', customer_id: null, assigned_to: OLI, created_by: OLI, ops_lead_id: null, site: null, value: 9000, updated_at: '2026-11-10T00:00:00Z' }],
    contractor_customers: [],
    quotes: [{ id: Q_OLI, contractor_id: M, number: 'Q-1001', name: 'Smith RV roof', status: 'open', audience: 'contractor', total: 1200, project_id: null, created_by_pro_user: OLI, created_at: '2026-11-12T00:00:00Z', expires_at: '2099-01-01T00:00:00Z' }],
    contractor_activity: [],
    contractor_member_removals: [],
    pro_sessions: [],
    ai_conversations: [],
    support_tickets: [],
  })
  // contractors.import_key is UNIQUE (021), checked at the insert itself, as Postgres does.
  db.unique.contractors = [['import_key']]
  // Postgres's own rules the reset leans on: one company per import_key (unique, above), a seat's company
  // must exist (foreign key), and created_at is the real time now (the double-press and leftover windows).
  db.hooks.before.push(({ table, op, query }) => {
    if (op !== 'insert') return
    const rows = [query.payload ?? []].flat()
    if (table === 'contractors' || table === 'pro_users') for (const r of rows) r.created_at = new Date().toISOString()
    if (table === 'contractor_members' && rows.some((r) => !db.tables.contractors.some((c) => c.id === r.contractor_id)))
      Object.assign(query, { failWith: { code: '23503', message: 'insert or update on table "contractor_members" violates foreign key constraint' } })
  })
  db.hooks.after.push(({ table, op }) => {
    if (op !== 'delete') return
    if (table === 'contractors') {
      const companies = new Set(db.tables.contractors.map((c) => c.id))
      for (const t of BY_COMPANY) if (db.tables[t]) db.tables[t] = db.tables[t].filter((r) => companies.has(r.contractor_id))
    }
    if (table === 'pro_users') {
      const logins = new Set(db.tables.pro_users.map((u) => u.id))
      for (const t of BY_LOGIN) if (db.tables[t]) db.tables[t] = db.tables[t].filter((r) => !r.pro_user_id || logins.has(r.pro_user_id))
    }
  })
  globalThis.__ct = { db, jar: new Map(), admin: AMBER, mail: [] }
  return db
}

/** Staff press "New contractor demo" on the View as page, in their own browser. */
async function press(admin = AMBER) {
  globalThis.__ct.admin = admin
  const res = await pressDemo(
    new Request('https://crazyseal.com/api/admin/view-as/demo/', {
      method: 'POST',
      headers: { origin: 'https://crazyseal.com', referer: 'https://crazyseal.com/portal/admin/dealers/view-as/' },
    }),
  )
  assert.equal(res.status, 303, await res.clone().text())
  assert.equal(new URL(res.headers.get('location')).pathname, '/portal/')
  const state = await getViewerState()
  assert.equal(state.status, 'ok')
  return state.viewer
}

/** Time passes: the demos made so far are older than a double press (and their logins than a failed start's). */
function later(db) {
  const ago = (ms) => new Date(Date.now() - ms).toISOString()
  for (const c of db.tables.contractors) if (demo.isDemoContractor(c)) c.created_at = ago(60_000)
  for (const u of db.tables.pro_users) if (demo.isDemoEmail(u.email)) u.created_at = ago(5 * 60_000)
}

const demoRows = (db) => ({
  companies: db.tables.contractors.filter((c) => demo.isDemoContractor(c)).length,
  logins: db.tables.pro_users.filter((u) => demo.isDemoEmail(u.email)).length,
})

test('pressing it opens the portal as a brand-new contractor: an active owner, the simple portal, nothing done yet', async () => {
  const db = world()
  const viewer = await press()
  assert.equal(viewer.viewAs?.adminName, 'Amber Ortiz', 'through View as, so staff can work in it')
  assert.equal(viewer.role, 'owner')
  assert.equal(viewer.contractor.company, demo.DEMO_COMPANY)
  assert.equal(viewer.contractor.is_listed, false, 'never on the website')
  assert.ok(demo.isDemoContractor(viewer.contractor) && demo.isDemoEmail(viewer.email))
  assert.equal(await getPortalView(viewer, viewer.contractor.id), 'simple', 'a new account starts in the simple portal')
  assert.equal(db.tables.contractor_activity.filter((a) => a.contractor_id === viewer.contractor.id).length, 0, 'its Activity starts empty (no visit line)')
  assert.equal(db.tables.pro_sessions.length, 0, 'no session for the demo login: only staff, through View as, get in')
  assert.deepEqual(demoRows(db), { companies: 1, logins: 1 })
})

test('every press deletes the last demo and everything done in it, and starts over with new ids', async () => {
  const db = world()
  const before = JSON.stringify({ c: db.tables.contractors, u: db.tables.pro_users, m: db.tables.contractor_members, p: db.tables.contractor_projects, q: db.tables.quotes })
  const first = await press()
  // Work done in the demo: a job, a quote, a chat with Crazy Curtis.
  const fd = new FormData()
  fd.set('name', 'Demo job')
  fd.set('customer_mode', 'none')
  await createProject(null, fd).catch((e) => assert.ok(e.redirectedTo, String(e)))
  assert.equal(db.tables.contractor_projects.filter((p) => p.contractor_id === first.contractor.id).length, 1)
  db.tables.quotes.push({ id: 'e0000000-0000-4000-8000-0000000000d1', contractor_id: first.contractor.id, number: 'Q-1002', name: 'Demo quote', status: 'open', audience: 'contractor', total: 800, created_by_pro_user: first.proUserId, created_at: '2026-12-14T00:00:00Z' })
  db.tables.ai_conversations.push({ id: 'chat-1', pro_user_id: first.proUserId, assistant: 'dealer' })

  later(db)
  const second = await press()
  assert.notEqual(second.contractor.id, first.contractor.id, 'a new company')
  assert.notEqual(second.proUserId, first.proUserId, 'a new login, so everything a browser remembers per login starts fresh too')
  assert.deepEqual(demoRows(db), { companies: 1, logins: 1 }, 'only the new demo is left')
  const left = (rows, key, id) => rows.filter((r) => r[key] === id).length
  assert.equal(left(db.tables.contractors, 'id', first.contractor.id), 0)
  assert.equal(left(db.tables.pro_users, 'id', first.proUserId), 0)
  assert.equal(left(db.tables.contractor_members, 'contractor_id', first.contractor.id), 0)
  assert.equal(left(db.tables.contractor_projects, 'contractor_id', first.contractor.id), 0)
  assert.equal(left(db.tables.quotes, 'contractor_id', first.contractor.id), 0, 'its quotes are deleted, not left without a company')
  assert.equal(left(db.tables.ai_conversations, 'pro_user_id', first.proUserId), 0)
  assert.equal(db.tables.contractor_projects.filter((p) => p.contractor_id === second.contractor.id).length, 0, 'the new demo has nothing in it')
  // Everything that isn't a demo is exactly as it was.
  const real = (rows) => rows.filter((r) => !demo.isDemoContractor(r) && !demo.isDemoEmail(r.email) && ![first.contractor.id, second.contractor.id].includes(r.contractor_id))
  assert.equal(
    JSON.stringify({ c: real(db.tables.contractors), u: real(db.tables.pro_users), m: real(db.tables.contractor_members), p: real(db.tables.contractor_projects), q: real(db.tables.quotes) }),
    before,
  )
})

test('each staff member has their own demo; pressing it never touches another\'s, or a real login on a demo\'s team', async () => {
  const db = world()
  const amber = await press(AMBER)
  globalThis.__ct.jar = new Map()
  const bo = await press(BO)
  assert.deepEqual(demoRows(db), { companies: 2, logins: 2 })
  // Someone put a real login on Amber's demo team (staff can't from the admin list, but say they could).
  db.tables.contractor_members.push({ pro_user_id: OLI, contractor_id: amber.contractor.id, role: 'admin', status: 'active', created_at: '2026-12-14T00:00:00Z', updated_at: '2026-12-14T00:00:00Z', accepted_at: '2026-12-14T00:00:00Z', access: null })
  // That real login also has a quote from the public builder: no company, its own.
  db.tables.quotes.push({ id: 'e0000000-0000-4000-8000-0000000000aa', contractor_id: null, number: 'Q-9001', name: 'Oli at home', status: 'open', audience: 'public', total: 300, created_by_pro_user: OLI, created_at: '2026-12-14T00:00:00Z' })
  globalThis.__ct.jar = new Map()
  later(db)
  await press(AMBER)
  assert.ok(db.tables.quotes.some((q) => q.id === 'e0000000-0000-4000-8000-0000000000aa'), 'a real login’s own quotes stay')
  assert.ok(db.tables.contractors.some((c) => c.id === bo.contractor.id), 'Bo’s demo stays')
  assert.ok(db.tables.pro_users.some((u) => u.id === bo.proUserId))
  assert.ok(db.tables.pro_users.some((u) => u.id === OLI), 'a real login is never deleted, even one on a demo team')
  assert.ok(db.tables.contractors.some((c) => c.id === M) && db.tables.quotes.some((q) => q.id === Q_OLI))
})

test('a login left over from a start that failed part way is found and deleted next time', async () => {
  const db = world()
  await press()
  // A start that made its login, then failed: the login is still there, on no team.
  const prefix = db.tables.pro_users.find((u) => demo.isDemoEmail(u.email)).email.split('.')[0]
  db.tables.pro_users.push({ id: 'a0000000-0000-4000-8000-0000000000ff', email: `${prefix}.deadbeef@${demo.DEMO_EMAIL_DOMAIN}`, display_name: 'Sam Sample', created_at: new Date(Date.now() - 3_600_000).toISOString() })
  globalThis.__ct.jar = new Map()
  later(db)
  await press()
  assert.deepEqual(demoRows(db), { companies: 1, logins: 1 })
})

test('nothing leaves a demo: invites, orders, a staff request, warranties, support messages', async () => {
  const db = world()
  const viewer = await press()
  const before = { mail: globalThis.__ct.mail.length, users: db.tables.pro_users.length, tickets: db.tables.support_tickets.length }

  const invite = await team.inviteTeamMember({ email: 'real.person@example.com', name: 'Real Person', role: 'member', access: ['quotes'] })
  assert.equal(invite.ok, false)
  assert.equal(invite.error, demo.DEMO_REFUSAL)

  const q = { id: 'e0000000-0000-4000-8000-0000000000d2', contractor_id: viewer.contractor.id, number: 'Q-2001', name: 'Demo', status: 'open', audience: 'contractor', total: 500, created_by_pro_user: viewer.proUserId, created_at: '2026-12-14T00:00:00Z', expires_at: '2099-01-01T00:00:00Z', lines: [{ sku: 'x' }], missing: [], handoff: null, revision: 1 }
  db.tables.quotes.push(q)
  const order = await placePortalOrder(q.id)
  assert.equal(order.ok, false)
  assert.equal(order.error, demo.DEMO_REFUSAL)
  assert.deepEqual(await createCheckout(q, { actor: 'test' }), { ok: false, error: demo.DEMO_REFUSAL }, 'no Shopify checkout, from the portal or the buyer link')
  assert.equal((await requestHandoff(q, 'specialist', { actor: 'test' })).queued, false, 'no request to staff')

  const warranty = await registerWarranty(new Request('https://crazyseal.com/api/portal/warranty/register/', { method: 'POST', headers: { origin: 'https://crazyseal.com' }, body: new FormData() }))
  assert.equal(warranty.status, 403)
  assert.equal((await warranty.json()).error, demo.DEMO_REFUSAL)
  const support = await supportMessage(new Request('https://crazyseal.com/api/pro/support/', { method: 'POST', headers: { origin: 'https://crazyseal.com' }, body: JSON.stringify({ body: 'Hello' }) }))
  assert.equal(support.status, 403)
  assert.equal(await createTicket({ kind: 'dealer_support', subject: 's', body: 'b', author: { type: 'system' }, contact: { email: viewer.email } }), null, 'and the ticket store refuses it too')

  assert.deepEqual({ mail: globalThis.__ct.mail.length, users: db.tables.pro_users.length, tickets: db.tables.support_tickets.length }, before)
})

test('demos stay out of the admin lists: contractors, accounts, View as, Quotes', async () => {
  const db = world()
  const viewer = await press()
  db.tables.quotes.push({ id: 'e0000000-0000-4000-8000-0000000000d3', contractor_id: viewer.contractor.id, number: 'Q-3001', name: 'Demo', status: 'open', audience: 'contractor', total: 500, created_at: '2026-12-14T00:00:00Z', expires_at: '2099-01-01T00:00:00Z' })
  db.tables.quotes.push({ id: 'e0000000-0000-4000-8000-0000000000d4', contractor_id: null, number: 'Q-3002', name: 'Website buyer', status: 'open', audience: 'public', total: 300, created_at: '2026-12-14T00:00:00Z', expires_at: '2099-01-01T00:00:00Z' })
  assert.deepEqual((await listAdminContractors()).map((c) => c.id), [M])
  assert.ok((await proUsers()).every((u) => !demo.isDemoEmail(u.email)))
  const quotes = await listAdminQuotes({ status: 'all', audience: 'all', q: '', page: 1 })
  assert.deepEqual(quotes.rows.map((r) => r.number).sort(), ['Q-1001', 'Q-3002'], 'a real contractor’s and a website buyer’s, not the demo’s')
  assert.equal(quotes.total, 2)
})

test('only demo rows are ever deleted: a company or login without the demo marks is left alone', async () => {
  const db = world()
  // A company whose key merely looks similar, and a real login with a similar address.
  db.tables.contractors.push({ id: 'c0000000-0000-4000-8000-0000000000aa', slug: 'x', company: 'X', import_key: 'auto:amber@crazyseal.com', is_listed: false })
  db.tables.pro_users.push({ id: 'a0000000-0000-4000-8000-0000000000aa', email: 'amber@demo.crazyseal.com', created_at: '2026-11-01T00:00:00Z' })
  await demo.clearDemo(AMBER.email)
  assert.ok(db.tables.contractors.some((c) => c.id === 'c0000000-0000-4000-8000-0000000000aa'))
  assert.ok(db.tables.pro_users.some((u) => u.id === 'a0000000-0000-4000-8000-0000000000aa'))
  assert.equal(demo.isDemoEmail('amber@demo.crazyseal.com'), false)
  assert.equal(demo.isDemoKey('auto:amber@crazyseal.com'), false)
})

test('nobody can sign in to a demo login: it has no password and no session, and its address takes no mail', async () => {
  world()
  const viewer = await press()
  const row = globalThis.__ct.db.tables.pro_users.find((u) => u.id === viewer.proUserId)
  assert.equal(row.password_hash ?? null, null, 'no password')
  assert.equal(globalThis.__ct.db.tables.pro_sessions.length, 0, 'no session: staff get in only through View as')
  assert.ok(row.email.endsWith('.invalid'), 'sign-in and reset links go to an address that never takes mail (sendEmail refuses it: tests/email)')
})

test('a double click (two presses at once, or a second within a few seconds) opens the same new demo, not two broken ones', async () => {
  const db = world()
  // Two tabs at once, from one staff member's browser pair.
  const a = new Map()
  const b = new Map()
  const [va, vb] = await Promise.all([asBrowser(a, () => press()), asBrowser(b, () => press())])
  assert.equal(va.contractor.id, vb.contractor.id, 'both tabs show the same demo')
  assert.equal(va.proUserId, vb.proUserId)
  assert.deepEqual(demoRows(db), { companies: 1, logins: 1 }, 'and nothing half-made is left behind')
  // A second press a moment later opens it again rather than deleting it.
  const again = await asBrowser(new Map(), () => press())
  assert.equal(again.contractor.id, va.contractor.id)
  // Once a few seconds have passed, a press starts over.
  later(db)
  const fresh = await asBrowser(new Map(), () => press())
  assert.notEqual(fresh.contractor.id, va.contractor.id)
  assert.deepEqual(demoRows(db), { companies: 1, logins: 1 })
})

test('a demo quote never emails Crazy Seal staff: not a freight quote, not deleting one that was with staff', async () => {
  const db = world()
  const viewer = await press()
  db.tables.outbox = []
  const quote = {
    id: 'e0000000-0000-4000-8000-0000000000f1', contractor_id: viewer.contractor.id, number: 'Q-4001', token: 'f'.repeat(32), name: 'Sam Sample', email: viewer.email,
    status: 'open', audience: 'contractor', source: 'portal', handoff: 'freight', inputs: {}, lines: [], total: 4200, subtotal_full: 4200, discount_pct: 0, discount_total: 0,
    shipping: 'freight', revision: 1, created_by_pro_user: viewer.proUserId, project_id: null, shopify_draft_order_id: null, shopify_order_id: null, checkout_at: null,
    priced_at: '2026-12-14T00:00:00Z', expires_at: '2099-01-01T00:00:00Z', created_at: '2026-12-14T00:00:00Z',
  }
  db.tables.quotes.push(quote)
  assert.equal(await emailStaff(quote, 'Contractor quote needs staff: freight to quote'), false)
  const deleted = await deletePortalQuote(quote.id)
  assert.equal(deleted.ok, true, deleted.error)
  assert.equal(db.tables.outbox.length, 0, 'no email queued for staff')
  assert.equal(globalThis.__ct.mail.length, 0, 'and none sent')
})

test('a quote saved in the old demo while it was being deleted goes with it too', async () => {
  const db = world()
  const first = await press()
  // Saved from another tab between the reset's "delete its quotes" and "delete the company": no company left.
  db.tables.quotes.push({ id: 'e0000000-0000-4000-8000-0000000000f2', contractor_id: null, number: 'Q-5001', name: 'Stray', status: 'open', audience: 'contractor', total: 100, created_by_pro_user: first.proUserId, created_at: '2026-12-14T00:00:00Z' })
  later(db)
  await press()
  assert.equal(db.tables.quotes.filter((q) => q.id === 'e0000000-0000-4000-8000-0000000000f2').length, 0)
  assert.ok(db.tables.quotes.some((q) => q.id === Q_OLI), 'a real one stays')
})

test('a new demo has the standard look: the browser\'s Look choice is cleared', async () => {
  world()
  globalThis.__ct.jar.set(PORTAL_THEME_COOKIE, 'sky')
  await press()
  assert.equal(globalThis.__ct.jar.has(PORTAL_THEME_COOKIE), false)
  // On the path it's set with (theme-actions.ts), or a browser keeps it.
  assert.deepEqual(globalThis.__ct.cookieDeletes.filter((d) => d.name === PORTAL_THEME_COOKIE), [{ name: PORTAL_THEME_COOKIE, path: '/portal' }])
})

test('a real contractor is never told it is a demo: when the check can\'t tell, it says try again', async () => {
  const db = world()
  assert.equal(await demo.demoCompanyRefusal(M), null, 'a real company: nothing held back')
  db.hooks.before.push(({ table, op, query }) => {
    if (table === 'contractors' && op === 'select' && String(query.columns ?? '').trim() === 'import_key') Object.assign(query, { failWith: { code: '57014', message: 'canceling statement due to statement timeout' } })
  })
  assert.equal(await demo.demoCompanyRefusal(M), demo.DEMO_UNSURE)
  const r = await inviteMember({ contractorId: M, email: 'new.person@example.com', role: 'admin', invitedBy: OLI, inviterName: 'Oli', origin: 'https://crazyseal.com' })
  assert.equal(r.ok, false)
  assert.equal(r.error, demo.DEMO_UNSURE, 'not the demo message')
  assert.equal(globalThis.__ct.mail.length, 0)
})

test('a reset deletes only the demo it saw: one another press made a moment later is never deleted', async () => {
  const db = world()
  // Press A saw no demo; meanwhile press B's company and login were made (B is still finishing).
  const b = await press()
  later(db) // even once it's old enough to be replaced
  const result = await demo.clearDemo(AMBER.email, { only: null })
  assert.deepEqual(result.companies, [], 'A had seen none, so it deletes none')
  assert.ok(db.tables.contractors.some((c) => c.id === b.contractor.id), 'B’s company stays')
  assert.ok(db.tables.pro_users.some((u) => u.id === b.proUserId), 'and its login')
  // Given the one it saw, it deletes exactly that one.
  assert.deepEqual((await demo.clearDemo(AMBER.email, { only: b.contractor.id })).companies, [b.contractor.id])
})
