// Replays the ContractorTeam model's shortest paths (docs/statecharts/contractor-team) against
// Crazy Seal's real code: getViewerState (every portal page load and every portal write's check),
// members.ts through the portal's Team page (team-actions.ts) and the staff Contractors page
// (contractor-portal-actions.ts), invite.ts, invitation-actions.ts, provision.ts and link.ts
// (with staff's "Bring Pro Hub accounts over"), createProject, and View as (view-as.ts). A fake
// database, fake browsers (each with its own cookies) and a fake staff sign-in.
//
// Each test replays a path on which a rule used to break (the "breaks" tests of 2026-12-05) and,
// since the fix of that day, asserts the rule holds there ("holds"). The fix put the team's rules in
// the database (039_contractor_team_guards.sql, 040's release): its triggers and functions run here
// as their JavaScript copies in db-guards.mjs, which db-guards.sql-check.mjs checks against the SQL.
// To play a race, a hook holds one request's query (before or after it runs) until another
// request has finished, in the order of the model's trace.
// Run with: node --import ./contractor-team.register.mjs --test contractor-team.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'

process.env.SUPABASE_SECRET_KEY = 'replay-only-secret'

const { asBrowser, currentBrowser, createTeamDb } = await import('./contractor-team.fakes.mjs')
const { getViewerState } = await import('@/lib/contractor/viewer')
const { changeTeamRole, setTeamAccess, inviteTeamMember } = await import('@/lib/contractor/team-actions')
const { addContractorPerson, removeContractorMember, setContractorMemberAccess, setContractorMemberRole } = await import(
  '@/lib/portal/admin/contractor-portal-actions'
)
const { acceptInvitation } = await import('@/lib/contractor/invitation-actions')
const { createProject } = await import('@/lib/contractor/project-actions')
const { syncProAccountsAction } = await import('@/lib/portal/admin/portal-sync-actions')
const { startViewAs } = await import('@/lib/pro/view-as')
const { createSession, setPasswordHash } = await import('@/lib/pro/auth')
const { SESSION_COOKIE } = await import('@/lib/pro/config')
const { matchContractor } = await import('@/lib/contractor/link')
const { companyHasRecords } = await import('@/lib/contractor/provision')
const { activateContractorOwner } = await import('@/lib/contractor/invite')
const { contractorCustomerIds } = await import('@/lib/contractor/orders')

// Contractor M, the one automatic company, and the people.
const M = 'c0000000-0000-4000-8000-000000000001'
const AUTO = 'c0000000-0000-4000-8000-0000000000a1'
const OLI = 'a0000000-0000-4000-8000-000000000001'
const ANN = 'a0000000-0000-4000-8000-000000000002'
const IVY = 'a0000000-0000-4000-8000-000000000003'
const EVE = 'a0000000-0000-4000-8000-000000000004'
const IVY_EMAIL = 'ivy@parkroofing.com'
const EVE_EMAIL = 'eve@marshrv.com'
const STAFF = { email: 'amber@crazyseal.com', name: 'Amber Ortiz', role: 'admin', via: 'staff' }

const account = (id, email, name, extra = {}) => ({
  id, email, display_name: name, business_name: null, phone: null, shopify_customer_id: null, status_override: null,
  password_hash: 'set', last_login_at: '2026-11-20T00:00:00Z', last_magic_link_at: null, invited_at: null, created_at: '2026-11-01T00:00:00Z', ...extra,
})
const contractor = (id, email, company, extra = {}) => ({
  id, slug: company.toLowerCase().replace(/\W+/g, '-'), segment: 'rv', company, first_name: null, goes_by: null, last_name: null,
  email, phone: null, is_listed: true, import_key: null, theme: 'seal', shopify_customer_ids: [], unlinked_customer_ids: [],
  source: 'admin', created_at: '2026-11-01T00:00:00Z', ...extra,
})
// An account's automatic company, as provisionCompany makes it.
const autoCompany = (owner, email) => contractor(AUTO, email, 'Own company', { is_listed: false, import_key: `auto:${owner}` })
// accepted_at as 039 fills it in for existing rows: when an active seat was made.
const seat = (id, contractorId, role, status, at) => ({
  pro_user_id: id, contractor_id: contractorId, role, status, title: null, invited_by: null, created_at: at, updated_at: at, accepted_at: status === 'active' ? at : null,
})

/** Team start: M's team is Oli and Ann, both active owners; Ivy owns her empty automatic company. */
function teamStart() {
  const db = createTeamDb({
    pro_users: [account(OLI, 'oli@marshrv.com', 'Oli Marsh'), account(ANN, 'ann@marshrv.com', 'Ann Lee'), account(IVY, IVY_EMAIL, 'Ivy Park', { shopify_customer_id: 'gid://shopify/Customer/77' })],
    contractors: [contractor(M, 'office@marshrv.com', 'Marsh RV Roofing'), autoCompany(IVY, IVY_EMAIL)],
    contractor_members: [
      seat(OLI, M, 'owner', 'active', '2026-11-01T00:00:01Z'),
      seat(ANN, M, 'owner', 'active', '2026-11-01T00:00:02Z'),
      seat(IVY, AUTO, 'owner', 'active', '2026-11-01T00:00:03Z'),
    ],
  })
  globalThis.__ct = { db, jar: new Map(), admin: STAFF, mail: [] }
  return db
}

/** Unclaimed start: M is on the list with Eve's email and no team; Eve owns her empty automatic company. Ivy has no account. */
function unclaimedStart() {
  const db = createTeamDb({
    pro_users: [account(EVE, EVE_EMAIL, 'Eve Marsh')],
    contractors: [contractor(M, EVE_EMAIL, 'Marsh RV Roofing'), autoCompany(EVE, EVE_EMAIL)],
    contractor_members: [seat(EVE, AUTO, 'owner', 'active', '2026-11-01T00:00:03Z')],
    // Eve has opened a sign-in link sent to her email (emailProven), so her email can claim M.
    pro_magic_links: [{ id: 'l1', email: EVE_EMAIL, token_hash: 'x', expires_at: '2026-11-01T01:00:00Z', used_at: '2026-11-01T00:10:00Z' }],
  })
  globalThis.__ct = { db, jar: new Map(), admin: STAFF, mail: [] }
  return db
}

/** A browser signed in to the portal as this account (a Pro Hub session cookie). */
async function signIn(id) {
  return new Map([[SESSION_COOKIE, await createSession(id, 'link')]])
}

/** Holds the first query that matches until released: `reached` resolves when it arrives (or, with after, once it has run). */
function pauseAt(db, match, { after = false } = {}) {
  let arrived, release
  const reached = new Promise((r) => (arrived = r))
  const gate = new Promise((r) => (release = r))
  let armed = true
  db.hooks[after ? 'after' : 'before'].push(async (q) => {
    if (armed && match(q)) {
      armed = false
      arrived()
      await gate
    }
  })
  return { reached, release }
}

/** Holds each of the first n matching queries until all n have arrived. */
function meetAt(db, n, match) {
  let open
  let count = 0
  const all = new Promise((r) => (open = r))
  db.hooks.before.push(async (q) => {
    if (count < n && match(q)) {
      if (++count === n) open()
      await all
    }
  })
}

const memberWrite = (op) => ({ table, op: o }) => table === 'contractor_members' && o === op
// matchContractor's owner count, from the given browser.
const ownerCountFrom = (jar) => ({ table, query }) => table === 'contractor_members' && query.counting && currentBrowser() === jar && query.filters.length === 3

// A server action that ends in redirect() comes back as { redirected }.
const settle = (p) => p.catch((e) => (e?.redirectedTo ? { redirected: e.redirectedTo } : Promise.reject(e)))
const form = (fields) => {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) fd.set(k, v)
  return fd
}

const seatOf = (db, id) => {
  const r = db.tables.contractor_members.find((m) => m.pro_user_id === id)
  return r ? { contractor: r.contractor_id === M ? 'M' : r.contractor_id === AUTO ? 'Auto' : r.contractor_id, role: r.role, status: r.status } : null
}
const ownersOf = (db, c, status) =>
  db.tables.contractor_members.filter((m) => m.contractor_id === c && m.role === 'owner' && m.status === status).map((m) => m.pro_user_id)
const peopleIn = (db, c) => db.tables.contractor_members.filter((m) => m.contractor_id === c).map((m) => m.pro_user_id)
const idOf = (db, email) => db.tables.pro_users.find((u) => u.email === email)?.id

/** What View as of M shows now, in staff's browser. */
async function viewAsM() {
  globalThis.__ct.jar = new Map()
  await startViewAs(STAFF, { contractorId: M })
  return getViewerState()
}

// ---------------------------------------------------------------------------------------------
// TeamKeepsAnActiveOwner

test('TeamKeepsAnActiveOwner holds: Oli and Ann each make the other an admin at the same moment, and one of them is refused', async () => {
  const db = teamStart()
  const oli = await signIn(OLI)
  const ann = await signIn(ANN)
  // Both requests check lastOwnerProblem (each sees the other as an active owner) before either
  // writes; the database checks again as each write lands.
  meetAt(db, 2, memberWrite('update'))
  const results = await Promise.all([asBrowser(ann, () => changeTeamRole(OLI, 'admin')), asBrowser(oli, () => changeTeamRole(ANN, 'admin'))])
  assert.deepEqual(results.map((r) => r.ok).sort(), [false, true], 'one change lands, the other is refused')
  assert.match(results.find((r) => !r.ok).error, /only active owner/)
  assert.equal(ownersOf(db, M, 'active').length, 1, 'M keeps an active owner')
})

test('TeamKeepsAnActiveOwner holds: Oli and Ann turn each other\'s access off at the same moment, and one of them is refused', async () => {
  const db = teamStart()
  const oli = await signIn(OLI)
  const ann = await signIn(ANN)
  meetAt(db, 2, memberWrite('update'))
  const results = await Promise.all([asBrowser(ann, () => setTeamAccess(OLI, false)), asBrowser(oli, () => setTeamAccess(ANN, false))])
  assert.deepEqual(results.map((r) => r.ok).sort(), [false, true])
  assert.equal(ownersOf(db, M, 'active').length, 1)
  const stillIn = ownersOf(db, M, 'active')[0] === OLI ? oli : ann
  assert.equal((await asBrowser(stillIn, () => getViewerState())).status, 'ok', 'someone can still open M\'s portal')
})

test('TeamKeepsAnActiveOwner holds: staff make Oli an admin while Oli makes Ann an admin, and one is refused', async () => {
  const db = teamStart()
  const oli = await signIn(OLI)
  meetAt(db, 2, memberWrite('update'))
  const results = await Promise.all([setContractorMemberRole(M, OLI, 'admin'), asBrowser(oli, () => changeTeamRole(ANN, 'admin'))])
  assert.deepEqual(results.map((r) => r.ok).sort(), [false, true])
  assert.equal(ownersOf(db, M, 'active').length, 1, 'M keeps an active owner')
})

test('TeamKeepsAnActiveOwner holds: staff make the invited owner Ivy an admin, she accepts before that lands, and the change is refused', async () => {
  const db = unclaimedStart()
  assert.equal((await addContractorPerson(M, { email: IVY_EMAIL, name: 'Ivy Park', role: 'owner' })).ok, true)
  const ivyId = idOf(db, IVY_EMAIL)
  // Ivy opens the invite email's link and sets her password: that signs her in.
  await setPasswordHash(ivyId, 'set', { proven: true })
  const ivy = await signIn(ivyId)
  // Staff's check reads Ivy as invited, so there is no active owner to keep; the write waits.
  const hold = pauseAt(db, ({ table, op, query }) => table === 'contractor_members' && op === 'update' && query.payload.role === 'admin')
  const byStaff = setContractorMemberRole(M, ivyId, 'admin')
  await hold.reached
  assert.deepEqual(await settle(asBrowser(ivy, () => acceptInvitation())), { redirected: '/portal/' })
  assert.deepEqual(seatOf(db, ivyId), { contractor: 'M', role: 'owner', status: 'active' }, 'M has an active owner now')
  hold.release()
  const result = await byStaff
  assert.equal(result.ok, false)
  assert.match(result.error, /only active owner/)
  assert.deepEqual(ownersOf(db, M, 'active'), [ivyId], 'and keeps her')
})

test('holds one change at a time: the last active owner cannot be made an admin, turned off or taken off', async () => {
  const db = teamStart()
  const oli = await signIn(OLI)
  assert.equal((await asBrowser(oli, () => changeTeamRole(ANN, 'admin'))).ok, true)
  for (const attempt of [() => setContractorMemberRole(M, OLI, 'admin'), () => setContractorMemberAccess(M, OLI, 'off'), () => removeContractorMember(M, OLI)]) {
    const result = await attempt()
    assert.equal(result.ok, false)
    assert.match(result.error, /only active owner/)
  }
  assert.deepEqual(ownersOf(db, M, 'active'), [OLI])
})

// ---------------------------------------------------------------------------------------------
// NothingLeftInAutoCompany

test('NothingLeftInAutoCompany holds: Oli invites Ivy while she makes a project in her own company, and the project is refused, not stranded', async () => {
  const db = teamStart()
  const oli = await signIn(OLI)
  const ivy = await signIn(IVY)
  // Ivy's createProject has checked her viewer (her automatic company); its insert waits.
  const hold = pauseAt(db, ({ table, op }) => table === 'contractor_projects' && op === 'insert')
  const making = settle(asBrowser(ivy, () => createProject(null, form({ name: 'Smith RV roof', customer_mode: 'none' }))))
  await hold.reached
  const invited = await asBrowser(oli, () => inviteTeamMember({ email: IVY_EMAIL, name: '', role: 'sales_rep' }))
  assert.equal(invited.ok, true, 'release_auto_company found nothing in her company, took her seat there and deleted it')
  assert.equal(db.tables.contractors.some((c) => c.id === AUTO), false, 'no empty company left behind')
  hold.release()
  const made = await making
  assert.equal(made.redirected, undefined)
  assert.equal(made.ok, false, 'the project insert is refused')
  assert.deepEqual(db.tables.contractor_projects, [], 'nothing stranded')
  assert.deepEqual(seatOf(db, IVY), { contractor: 'M', role: 'sales_rep', status: 'invited' })
})

test('NothingLeftInAutoCompany holds: a project saved first keeps Ivy in her own company, and the invite says so', async () => {
  const db = teamStart()
  const oli = await signIn(OLI)
  const ivy = await signIn(IVY)
  assert.match((await settle(asBrowser(ivy, () => createProject(null, form({ name: 'Smith RV roof', customer_mode: 'none' }))))).redirected, /^\/portal\/projects\//)
  const invited = await asBrowser(oli, () => inviteTeamMember({ email: IVY_EMAIL, name: '', role: 'sales_rep' }))
  assert.equal(invited.ok, false)
  assert.match(invited.error, /already on another company/)
  assert.deepEqual(seatOf(db, IVY), { contractor: 'Auto', role: 'owner', status: 'active' })
})

test('NothingLeftInAutoCompany holds: staff add Eve to M as owner while she makes a project, and the project is refused', async () => {
  const db = unclaimedStart()
  const eve = await signIn(EVE)
  // Eve's createProject: getViewerState has read her automatic company and matched M; it waits.
  const hold = pauseAt(db, ownerCountFrom(eve), { after: true })
  const making = settle(asBrowser(eve, () => createProject(null, form({ name: 'Garage roof', customer_mode: 'none' }))))
  await hold.reached
  assert.equal((await addContractorPerson(M, { email: EVE_EMAIL, name: '', role: 'owner' })).ok, true, 'the invite releases her empty company')
  hold.release()
  const made = await making
  assert.equal(made.ok, false, 'her request still had the automatic company, which is gone: the insert is refused')
  assert.deepEqual(db.tables.contractor_projects, [])
  // Her next page load activates her seat (her own email): she is in M.
  assert.equal((await asBrowser(eve, () => getViewerState())).viewer.contractor.id, M)
  assert.deepEqual(seatOf(db, EVE), { contractor: 'M', role: 'owner', status: 'active' })
})

test('NothingLeftInAutoCompany holds: one of Eve\'s tabs moves her to M while the other makes a project, and the project is refused', async () => {
  const db = unclaimedStart()
  const eve = await signIn(EVE)
  const tab1 = new Map(eve)
  const tab2 = new Map(eve)
  const hold = pauseAt(db, ownerCountFrom(tab2), { after: true })
  const making = settle(asBrowser(tab2, () => createProject(null, form({ name: 'Garage roof', customer_mode: 'none' }))))
  await hold.reached
  const loaded = await asBrowser(tab1, () => getViewerState())
  assert.equal(loaded.viewer.contractor.id, M, 'tab 1 moved her to M')
  hold.release()
  assert.equal((await making).ok, false)
  assert.deepEqual(db.tables.contractor_projects, [])
  assert.deepEqual(seatOf(db, EVE), { contractor: 'M', role: 'owner', status: 'active' })
})

test('NothingLeftInAutoCompany holds: staff\'s sync moves Eve to M while she makes a project, and the project is refused', async () => {
  const db = unclaimedStart()
  const eve = await signIn(EVE)
  const hold = pauseAt(db, ownerCountFrom(eve), { after: true })
  const making = settle(asBrowser(eve, () => createProject(null, form({ name: 'Garage roof', customer_mode: 'none' }))))
  await hold.reached
  const synced = await syncProAccountsAction()
  assert.match(synced.message, /^1 linked to their contractor/)
  hold.release()
  assert.equal((await making).ok, false)
  assert.deepEqual(db.tables.contractor_projects, [])
  assert.deepEqual(seatOf(db, EVE), { contractor: 'M', role: 'owner', status: 'active' })
})

// ---------------------------------------------------------------------------------------------
// ClaimOnlyWhileOwnerless (and what View as then shows)

test('ClaimOnlyWhileOwnerless holds: staff add Ivy as M\'s owner (invited) while Eve\'s page load claims M; M had no active owner, and View as shows M', async () => {
  const db = unclaimedStart()
  const eve = await signIn(EVE)
  // Eve's page load has matched M (no owner yet); it waits before releasing her company.
  const hold = pauseAt(db, ownerCountFrom(eve), { after: true })
  const loading = asBrowser(eve, () => getViewerState())
  await hold.reached
  assert.equal((await addContractorPerson(M, { email: IVY_EMAIL, name: 'Ivy Park', role: 'owner' })).ok, true)
  hold.release()
  // "Has an owner" means an active owner everywhere: Ivy has only been invited, so M has none, and
  // claim_contractor_owner (one locked step) links Eve, M's own email.
  assert.equal((await loading).viewer.contractor.id, M)
  assert.deepEqual(seatOf(db, EVE), { contractor: 'M', role: 'owner', status: 'active' })
  const view = await viewAsM()
  assert.equal(view.status, 'ok', 'View as opens M\'s portal, as its active owner')
  assert.equal(view.viewer.contractor.id, M)
})

test('ClaimOnlyWhileOwnerless holds: once M has an active owner, a claim by email is refused in the same locked step', async () => {
  const db = unclaimedStart()
  const eve = await signIn(EVE)
  const hold = pauseAt(db, ownerCountFrom(eve), { after: true })
  const loading = asBrowser(eve, () => getViewerState())
  await hold.reached
  // Meanwhile M gets an active owner (Oli, already on its team).
  db.tables.pro_users.push(account(OLI, 'oli@marshrv.com', 'Oli Marsh'))
  db.tables.contractor_members.push(seat(OLI, M, 'owner', 'active', '2026-12-01T00:00:00Z'))
  hold.release()
  assert.equal((await loading).viewer.contractor.id, AUTO, 'Eve stays in her own company')
  assert.deepEqual(ownersOf(db, M, 'active'), [OLI])
})

// ---------------------------------------------------------------------------------------------
// OnlyAcceptingJoins

test('OnlyAcceptingJoins holds: Oli turns an invited Ivy off and on again, and she is invited again, not on the team', async () => {
  const db = teamStart()
  const oli = await signIn(OLI)
  const ivy = await signIn(IVY)
  assert.equal((await asBrowser(oli, () => inviteTeamMember({ email: IVY_EMAIL, name: '', role: 'sales_rep' }))).ok, true)
  assert.deepEqual(seatOf(db, IVY), { contractor: 'M', role: 'sales_rep', status: 'invited' })
  assert.equal((await asBrowser(oli, () => setTeamAccess(IVY, false))).ok, true)
  assert.equal((await asBrowser(oli, () => setTeamAccess(IVY, true))).ok, true)
  // She never accepted (accepted_at is empty), so back on is invited.
  assert.deepEqual(seatOf(db, IVY), { contractor: 'M', role: 'sales_rep', status: 'invited' })
  const state = await asBrowser(ivy, () => getViewerState())
  assert.equal(state.status, 'personal')
  assert.equal(state.invitation?.contractorId, M, 'her portal asks her to accept')
  assert.equal((await contractorCustomerIds({ id: M, shopify_customer_ids: [] })).includes('gid://shopify/Customer/77'), false, 'her orders aren\'t M\'s')
})

test('OnlyAcceptingJoins holds: someone who had accepted comes back on as active', async () => {
  const db = teamStart()
  const oli = await signIn(OLI)
  const ivy = await signIn(IVY)
  await asBrowser(oli, () => inviteTeamMember({ email: IVY_EMAIL, name: '', role: 'sales_rep' }))
  await settle(asBrowser(ivy, () => acceptInvitation()))
  assert.equal((await asBrowser(oli, () => setTeamAccess(IVY, false))).ok, true)
  assert.equal((await asBrowser(oli, () => setTeamAccess(IVY, true))).ok, true)
  assert.deepEqual(seatOf(db, IVY), { contractor: 'M', role: 'sales_rep', status: 'active' })
})

// ---------------------------------------------------------------------------------------------
// OffStaysOff

test('OffStaysOff holds: staff turn the contractor\'s own email off and take it off the team, and her email no longer links her back', async () => {
  const db = unclaimedStart()
  const eve = await signIn(EVE)
  assert.equal((await addContractorPerson(M, { email: EVE_EMAIL, name: '', role: 'owner' })).ok, true)
  assert.deepEqual(seatOf(db, EVE), { contractor: 'M', role: 'owner', status: 'invited' })
  assert.equal((await setContractorMemberAccess(M, EVE, 'off')).ok, true)
  assert.equal((await asBrowser(eve, () => getViewerState())).disabled, true, 'while her seat is off she is kept out')
  assert.equal((await removeContractorMember(M, EVE)).ok, true)
  const state = await asBrowser(eve, () => getViewerState())
  assert.notEqual(state.viewer?.contractor.id, M, 'not M\'s portal')
  assert.notEqual(seatOf(db, EVE)?.contractor, 'M')
  // Inviting her again is how she comes back.
  assert.equal((await addContractorPerson(M, { email: EVE_EMAIL, name: '', role: 'owner' })).ok, true)
  assert.equal((await asBrowser(eve, () => getViewerState())).viewer.contractor.id, M)
})

test('holds: Ivy accepting while Oli turns her access off leaves her off', async () => {
  const db = teamStart()
  const oli = await signIn(OLI)
  const ivy = await signIn(IVY)
  await asBrowser(oli, () => inviteTeamMember({ email: IVY_EMAIL, name: '', role: 'sales_rep' }))
  // acceptInvitation has read the invitation; its update (filtered on status 'invited') waits.
  const hold = pauseAt(db, ({ table, op, query }) => table === 'contractor_members' && op === 'update' && query.payload.status === 'active' && currentBrowser() === ivy)
  const accepting = settle(asBrowser(ivy, () => acceptInvitation()))
  await hold.reached
  assert.equal((await asBrowser(oli, () => setTeamAccess(IVY, false))).ok, true)
  hold.release()
  await accepting
  assert.deepEqual(seatOf(db, IVY), { contractor: 'M', role: 'sales_rep', status: 'disabled' }, 'still off')
  assert.equal((await asBrowser(ivy, () => getViewerState())).disabled, true)
  // The accept still logs that she joined (it doesn't check that its update changed a row).
  assert.ok(db.tables.contractor_activity.some((a) => /accepted the invitation and joined the team/.test(a.summary)))
})

// ---------------------------------------------------------------------------------------------
// ViewAsOpensThePortal and OwnerMeansTheSame

test('ViewAsOpensThePortal holds: staff add Ivy as M\'s owner, and View as M opens M\'s portal', async () => {
  unclaimedStart()
  assert.equal((await addContractorPerson(M, { email: IVY_EMAIL, name: 'Ivy Park', role: 'owner' })).ok, true)
  const view = await viewAsM()
  assert.equal(view.status, 'ok')
  assert.equal(view.viewer.contractor.id, M)
  assert.ok(view.viewer.viewAs, 'shown as a view')
})

test('ViewAsOpensThePortal holds after a contractor activates with Forgot password, and she sees her portal too', async () => {
  // M is on the list with Eve's email and Eve has no account yet.
  const db = createTeamDb({ pro_users: [], contractors: [contractor(M, EVE_EMAIL, 'Marsh RV Roofing')], contractor_members: [] })
  globalThis.__ct = { db, jar: new Map(), admin: STAFF, mail: [] }
  assert.equal(await activateContractorOwner(EVE_EMAIL), true)
  const eveId = idOf(db, EVE_EMAIL)
  assert.deepEqual(seatOf(db, eveId), { contractor: 'M', role: 'owner', status: 'invited' })
  const view = await viewAsM()
  assert.equal(view.status, 'ok', 'staff see M\'s portal (its base view: no active owner yet)')
  assert.equal(view.viewer.contractor.id, M)
  const eve = await signIn(eveId)
  const own = await asBrowser(eve, () => getViewerState())
  assert.equal(own.status, 'ok')
  assert.equal(own.viewer.contractor.id, M)
})

test('ViewAsOpensThePortal holds with an active owner, when an invited owner was added first', async () => {
  const db = unclaimedStart()
  const eve = await signIn(EVE)
  await addContractorPerson(M, { email: IVY_EMAIL, name: 'Ivy Park', role: 'owner' })
  await addContractorPerson(M, { email: EVE_EMAIL, name: '', role: 'owner' })
  await asBrowser(eve, () => getViewerState())
  assert.deepEqual(seatOf(db, EVE), { contractor: 'M', role: 'owner', status: 'active' }, 'Eve is an active owner')
  const view = await viewAsM()
  assert.equal(view.status, 'ok')
  assert.equal(view.viewer.contractor.id, M)
  assert.equal(view.viewer.proUserId, EVE, 'through its active owner')
})

test('OwnerMeansTheSame holds: with only an invited owner, every check says M has no owner yet', async () => {
  const db = unclaimedStart()
  const eve = await signIn(EVE)
  await addContractorPerson(M, { email: IVY_EMAIL, name: 'Ivy Park', role: 'owner' })
  const ivyId = idOf(db, IVY_EMAIL)
  // link.ts: an invited owner hasn't taken M, so Eve (M's own email, proven) can claim it.
  assert.deepEqual(await matchContractor({ id: EVE, email: EVE_EMAIL, display_name: null, shopify_customer_id: null }), { kind: 'match', contractorId: M })
  assert.equal((await asBrowser(eve, () => getViewerState())).viewer.contractor.id, M)
  // members.ts: Ivy is not an active owner, so turning her off is fine, and M keeps Eve.
  assert.equal((await setContractorMemberAccess(M, ivyId, 'off')).ok, true)
  assert.deepEqual(ownersOf(db, M, 'active'), [EVE])
})

test('holds: an account that never proved its email is not linked to the contractor with that email', async () => {
  const db = unclaimedStart()
  db.tables.pro_magic_links.length = 0
  const eve = await signIn(EVE)
  assert.deepEqual(await matchContractor({ id: EVE, email: EVE_EMAIL, display_name: null, shopify_customer_id: null }), { kind: 'none' })
  assert.equal((await asBrowser(eve, () => getViewerState())).viewer.contractor.id, AUTO)
  assert.deepEqual(peopleIn(db, M), [])
})
