// A contractor's pipeline (brief 9, 2026-12-08): the portal's Leads & quotes page and what staff see
// on the contractor's record, the Contractors list and Demand for Thermo. Each reads the one pipeline
// that exists (contractor projects with their Crazy Seal quotes) through the same rules as the pages
// it summarizes. Nothing here writes: the tests also check no table changes.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup } from '../helpers.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'publishable'

const shared = await import('@/lib/contractor/pipeline-shared')
const { getPipeline } = await import('@/lib/contractor/pipeline')
const { adminOpensQuote, getContractorPipeline, getPipelineSummaries, getDemandLines, demandRows, closeBucket, openCount } = await import('@/lib/portal/admin/contractor-pipeline')
const { GET: demandCsv } = await import('@/app/portal/admin/dealers/contractors/demand/csv/route')
const { safePortalNext } = await import('@/lib/contractor/next-path')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')

const US = '11111111-1111-4111-8111-111111111111'
const THEM = '22222222-2222-4222-8222-222222222222'
const OWNER = 'aaaaaaaa-0000-4000-8000-000000000001'
const REP = 'aaaaaaaa-0000-4000-8000-000000000002'
const OTHER = 'aaaaaaaa-0000-4000-8000-000000000003'
const OPS = 'aaaaaaaa-0000-4000-8000-000000000004'
const id = (n) => `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, '0')}`

const DAY = 86_400_000
const ago = (days) => new Date(Date.now() - days * DAY).toISOString()
const ahead = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString()
const dateIn = (days) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10)

const inputs = { application: 'rv', installMethod: 'over-existing', sqft: null, rvLengthFt: 30, seamsFt: 0, color: 'White' }
const line = (title, variant, quantity, total) => ({ variant_id: `v-${title}-${variant}`, product_handle: title.toLowerCase().replace(/\s+/g, '-'), product_title: title, variant_title: variant, image: null, quantity, unit_full: 1, unit_price: 1, line_total: total, unit_cost: 123, detail: '' })

function viewer(role, proUserId, contractorId = US) {
  return {
    proUserId,
    hasAccount: true,
    role,
    member: null,
    viewAs: null,
    name: 'Someone',
    firstName: 'Some',
    contractorName: 'Us Roofing',
    contractor: { id: contractorId, rep_id: null, payment_terms: 'card', pricing_tier_id: null },
  }
}

/** A company with a bit of everything: leads, quotes in each state, jobs in each stage, two sales reps. */
function world(extra = {}) {
  clearAdminCache()
  const projects = [
    { id: id(1), contractor_id: US, name: 'Smith RV roof', stage: 'lead', value: 0, customer_id: id(101), lead_id: id(201), source: 'Crazy Seal page', assigned_to: REP, created_by: null, created_at: ago(5), updated_at: ago(5), site: { city: 'Austin', state: 'TX' } },
    { id: id(2), contractor_id: US, name: 'Jones barn', stage: 'lead', value: 9000, customer_id: id(102), assigned_to: OTHER, created_by: OTHER, created_at: ago(1), updated_at: ago(1) },
    { id: id(3), contractor_id: US, name: 'Lee RV', stage: 'quoted', value: 4000, customer_id: null, assigned_to: REP, created_by: REP, created_at: ago(9), updated_at: ago(2) },
    { id: id(4), contractor_id: US, name: 'Park shop', stage: 'quoted', value: 7000, customer_id: null, assigned_to: OTHER, created_by: OTHER, created_at: ago(30), updated_at: ago(20) },
    { id: id(5), contractor_id: US, name: 'Won warehouse', stage: 'won', value: 25000, customer_id: null, assigned_to: OTHER, created_by: OTHER, expected_close: dateIn(3), created_at: ago(40), updated_at: ago(16) },
    { id: id(6), contractor_id: US, name: 'Installing RV', stage: 'in_progress', install_step: 'seams', value: 3000, assigned_to: REP, created_by: REP, created_at: ago(40), updated_at: ago(1) },
    { id: id(7), contractor_id: US, name: 'Done lately', stage: 'complete', value: 5000, completed_on: dateIn(-10), assigned_to: OTHER, created_by: OTHER, created_at: ago(90), updated_at: ago(10) },
    { id: id(8), contractor_id: US, name: 'Done long ago', stage: 'complete', value: 5000, completed_on: dateIn(-200), assigned_to: OTHER, created_by: OTHER, created_at: ago(300), updated_at: ago(200) },
    { id: id(9), contractor_id: US, name: 'Lost one', stage: 'lost', value: 100, assigned_to: OTHER, created_by: OTHER, created_at: ago(30), updated_at: ago(30) },
    { id: id(10), contractor_id: THEM, name: 'Their lead', stage: 'lead', value: 1, assigned_to: null, created_by: null, created_at: ago(3), updated_at: ago(3) },
  ]
  const quotes = [
    // Ready, on Lee RV (the rep's), runs out in 10 hours.
    { id: id(301), number: 'Q-301', contractor_id: US, project_id: id(3), created_by_pro_user: REP, rep_id: null, audience: 'contractor', source: 'portal', status: 'open', total: '1200.00', expires_at: ahead(10), inputs, missing: [], lines: [line('Crazy Seal', 'White / 5 Gallon', 4, 1000), line('Seam tape', '50 ft', 2, 200)], created_at: ago(2), updated_at: ago(2) },
    // Ready, on the won job (someone else's), runs out in 3 days.
    { id: id(302), number: 'Q-302', contractor_id: US, project_id: id(5), created_by_pro_user: OTHER, rep_id: 'rep-x', audience: 'contractor', source: 'portal', status: 'open', total: '8000.00', expires_at: ahead(72), inputs, missing: ['phone'], lines: [line('Crazy Seal', 'White / 275 Gallon Tote', 1, 8000)], created_at: ago(16), updated_at: ago(16) },
    // At checkout, no project.
    { id: id(303), number: 'Q-303', contractor_id: US, project_id: null, created_by_pro_user: OWNER, rep_id: null, audience: 'contractor', source: 'admin', created_by_staff: 'staff-1', status: 'checkout', total: '500.00', expires_at: ahead(30), inputs, missing: [], lines: [line('Crazy Seal', 'White / 1 Gallon', 5, 500)], created_at: ago(1), updated_at: ago(1) },
    // Price ran out 4 days ago.
    { id: id(304), number: 'Q-304', contractor_id: US, project_id: null, created_by_pro_user: REP, rep_id: null, audience: 'contractor', source: 'portal', status: 'open', total: '300.00', expires_at: ago(4), inputs, missing: [], lines: [line('Crazy Seal', 'Gray / 3 Gallon', 2, 300)], created_at: ago(8), updated_at: ago(8) },
    // Not open: ordered, lost; and another company's.
    { id: id(305), number: 'Q-305', contractor_id: US, project_id: null, created_by_pro_user: REP, status: 'ordered', total: '999.00', expires_at: ago(1), inputs, missing: [], lines: [], created_at: ago(20), updated_at: ago(20) },
    { id: id(306), number: 'Q-306', contractor_id: US, project_id: null, created_by_pro_user: REP, status: 'lost', total: '999.00', expires_at: ago(1), inputs, missing: [], lines: [], created_at: ago(20), updated_at: ago(20) },
    { id: id(307), number: 'Q-307', contractor_id: THEM, project_id: null, created_by_pro_user: null, status: 'open', total: '700.00', expires_at: ahead(5), inputs, missing: [], lines: [line('Crazy Seal', 'White / 5 Gallon', 2, 700)], created_at: ago(1), updated_at: ago(1) },
  ]
  const db = setup({
    tables: {
      contractors: [
        { id: US, company: 'Us Roofing', first_name: 'Una', last_name: 'Us' },
        { id: THEM, company: 'Them Coatings', first_name: 'Theo', last_name: 'Them' },
      ],
      contractor_members: [
        { pro_user_id: OWNER, contractor_id: US, role: 'owner', status: 'active', created_at: '2026-01-01' },
        { pro_user_id: REP, contractor_id: US, role: 'sales_rep', status: 'active', created_at: '2026-01-02' },
        { pro_user_id: OTHER, contractor_id: US, role: 'sales_manager', status: 'active', created_at: '2026-01-03' },
        { pro_user_id: OPS, contractor_id: US, role: 'operations', status: 'active', created_at: '2026-01-04' },
      ],
      pro_users: [
        { id: OWNER, email: 'owner@us.com', display_name: 'Olive Owner' },
        { id: REP, email: 'rep@us.com', display_name: 'Rex Rep' },
        { id: OTHER, email: 'mgr@us.com', display_name: 'Mona Manager' },
        { id: OPS, email: 'ops@us.com', display_name: 'Otto Ops' },
      ],
      contractor_customers: [
        { id: id(101), contractor_id: US, name: 'Sam Smith', phone: '(512) 555-0101', email: 'sam@example.com', assigned_to: REP, created_by: null },
        { id: id(102), contractor_id: US, name: 'Jo Jones', phone: '(512) 555-0102', email: 'jo@example.com', assigned_to: OTHER, created_by: OTHER },
      ],
      contractor_projects: projects,
      quotes,
      leads: [
        // A request from our page the contractor hasn't opened yet.
        { id: id(202), contractor_id: US, name: 'New Requester', email: 'new@example.com', phone: '555-0202', status: 'new', created_at: ago(20), rv_length: '32 ft', location: '78701' },
        // One they opened (imported as project 1), one closed, and one for another contractor.
        { id: id(201), contractor_id: US, name: 'Sam Smith', status: 'new', created_at: ago(5) },
        { id: id(203), contractor_id: US, name: 'Closed Requester', status: 'closed', created_at: ago(20) },
        { id: id(204), contractor_id: THEM, name: 'Their Requester', status: 'new', created_at: ago(2) },
        // Referred by staff (migration 058): open, and won.
        { id: id(205), contractor_id: null, referred_contractor_id: US, referred_at: ago(6), name: 'Referred Rita', phone: '555-0205', status: 'contacted', created_at: ago(7) },
        { id: id(206), contractor_id: null, referred_contractor_id: US, referred_at: ago(6), name: 'Referred Won', status: 'won', created_at: ago(7) },
      ],
      contractor_lead_imports: [{ lead_id: id(201), contractor_id: US }],
      contractor_activity: [
        { id: 1, at: ago(2), contractor_id: US, actor_name: 'Amber (Crazy Seal)', actor_role: 'crazy_seal', action: 'view_as', entity: 'session', summary: 'Amber from Crazy Seal opened the portal to help' },
        { id: 2, at: ago(18), contractor_id: US, actor_name: 'Rex Rep', actor_role: 'sales_rep', action: 'update', entity: 'quotes', summary: 'Rex Rep refreshed prices on Q-301' },
        { id: 3, at: ago(1), contractor_id: US, actor_name: 'Crazy Seal website', actor_role: null, action: 'request', entity: 'projects', summary: 'Quote request' },
        { id: 4, at: ago(40), contractor_id: THEM, actor_name: 'Theo', actor_role: 'owner', action: 'create', entity: 'projects', summary: 'Theo added a project' },
      ],
      ...extra,
    },
  })
  return db
}

/** Every table with rows in it (a read of a table the world didn't seed leaves an empty one behind in the fake). */
const snapshot = (db) => JSON.stringify(Object.fromEntries(Object.entries(db.tables).filter(([, rows]) => rows.length)))

// ─── The rules ───────────────────────────────────────────────────────────

test('a quote is ready, at checkout or expired while it is open, and nothing once it is not', () => {
  const now = Date.now()
  assert.equal(shared.quoteState({ status: 'open', expires_at: ahead(1) }, now), 'ready')
  assert.equal(shared.quoteState({ status: 'checkout', expires_at: ahead(1) }, now), 'checkout')
  assert.equal(shared.quoteState({ status: 'checkout', expires_at: ago(1) }, now), 'expired')
  assert.equal(shared.quoteState({ status: 'ordered', expires_at: ahead(1) }, now), null)
  assert.equal(shared.quoteState({ status: 'lost', expires_at: ahead(1) }, now), null)
})

test('a contractor is quiet only with something open, counting from their last activity or their oldest open item, whichever is later', () => {
  // One clock reading for "now" and every date in the test, so a millisecond tick can't make 3 days read as 2.
  const now = Date.now()
  const ago = (days) => new Date(now - days * DAY).toISOString()
  assert.equal(shared.idleDays({ open: 0, lastActivityAt: ago(90), oldestOpenAt: null }, now), null, 'nothing open: nothing to be quiet about')
  assert.equal(shared.idleDays({ open: 2, lastActivityAt: ago(30), oldestOpenAt: ago(3) }, now), 3, 'a lead from 3 days ago has waited 3 days, not 30')
  assert.equal(shared.idleDays({ open: 2, lastActivityAt: ago(2), oldestOpenAt: ago(40) }, now), 2)
  assert.equal(shared.idleDays({ open: 1, lastActivityAt: null, oldestOpenAt: ago(15) }, now), 15)
  assert.equal(shared.isQuiet({ open: 1, lastActivityAt: null, oldestOpenAt: ago(15) }, 14, now), true)
  assert.equal(shared.isQuiet({ open: 1, lastActivityAt: null, oldestOpenAt: ago(15) }, 30, now), false)
  assert.equal(shared.QUIET_DAYS, 14)
  assert.equal(shared.isOpenLeadStatus(null), true)
  assert.equal(shared.isOpenLeadStatus('quoted'), true)
  for (const closed of ['won', 'lost', 'closed', 'spam']) assert.equal(shared.isOpenLeadStatus(closed), false, closed)
})

test('gallons come from a product\'s size, a tote counts its gallons, and caulk or tape is in units', () => {
  assert.equal(shared.lineGallons({ product_title: 'Crazy Seal', variant_title: 'White / 5 Gallon' }), 5)
  assert.equal(shared.lineGallons({ product_title: 'Crazy Seal', variant_title: 'Gray / 3 gal' }), 3)
  assert.equal(shared.lineGallons({ product_handle: 'crazy-seal-tote', product_title: 'Crazy Seal Tote', variant_title: 'White' }), 275)
  assert.equal(shared.lineGallons({ product_title: 'Crazy Seal', variant_title: 'White / 275 Gallon Tote' }), 275)
  assert.equal(shared.lineGallons({ product_title: 'Seam tape', variant_title: '50 ft' }), null)
  assert.equal(shared.lineGallons({ product_title: 'Caulk', variant_title: 'Case of 12 tubes' }), null)
  assert.equal(shared.timeLeft(ahead(5.5), Date.now()), '5h left')
  assert.equal(shared.timeLeft(ahead(72.5), Date.now()), '3 days left')
  assert.equal(shared.timeLeft(ago(1), Date.now()), 'Ended')
})

// ─── The portal ──────────────────────────────────────────────────────────

test('the owner sees every open lead, quote and job, each once, with recent finished jobs only', async () => {
  const db = world()
  const before = snapshot(db)
  const data = await getPipeline(viewer('owner', OWNER))
  const view = shared.arrangePipeline(data, false)
  assert.deepEqual(view.leads.map((p) => p.name).sort(), ['Jones barn', 'Smith RV roof'])
  assert.deepEqual(view.quotes.map((q) => q.number), ['Q-301', 'Q-302', 'Q-303', 'Q-304'], 'ready (soonest first), at checkout, expired; never ordered, lost or another company\'s')
  assert.deepEqual(view.quoteGroups.map((g) => [g.state, g.count, g.value]), [['ready', 2, 9200], ['checkout', 1, 500], ['expired', 1, 300]])
  assert.deepEqual(view.quoted.items.map((p) => p.name), ['Park shop'], 'Lee RV has an open quote, so it shows once, as that quote')
  assert.deepEqual(view.jobGroups.map((g) => [g.stage, g.items.map((p) => p.name)]), [['won', ['Won warehouse']], ['ordered', []], ['in_progress', ['Installing RV']], ['complete', ['Done lately']]])
  assert.deepEqual(view.totals.jobs, { count: 2, value: 28000 }, 'finished jobs don\'t count as underway')
  const won = data.projects.find((p) => p.name === 'Won warehouse')
  assert.deepEqual(won.quoteIds, [id(302)], 'the won job knows its quote, for Order materials')
  const smith = data.projects.find((p) => p.name === 'Smith RV roof')
  assert.equal(smith.fromWebsite, true)
  assert.equal(smith.phone, '(512) 555-0101')
  assert.equal(smith.place, 'Austin, TX')
  assert.deepEqual(data.quotes.find((q) => q.number === 'Q-302').missing, ['Phone number'])
  assert.ok(!JSON.stringify(data).includes('unit_cost'), 'no costs reach the page')
  assert.equal(snapshot(db), before, 'reading the pipeline changes nothing')
})

test('a sales rep sees only their own projects and quotes, and only their own customers\' phone numbers', async () => {
  world()
  const data = await getPipeline(viewer('sales_rep', REP))
  assert.deepEqual(data.projects.map((p) => p.name).sort(), ['Installing RV', 'Lee RV', 'Smith RV roof'])
  assert.deepEqual(data.quotes.map((q) => q.number), ['Q-301', 'Q-304'], 'the quotes they made, as on the Quotes list')
  assert.ok(data.projects.every((p) => p.mine))
  assert.deepEqual(data.can, { createQuote: true, order: false, editProjects: true, customers: true })
  assert.equal(data.projects.find((p) => p.name === 'Smith RV roof').teammateQuotes, 0)
})

test('a teammate\'s quote on a sales rep\'s job is counted, not shown, so the page doesn\'t offer to price it twice', async () => {
  const db = world()
  db.tables.quotes.push({ id: id(308), number: 'Q-308', contractor_id: US, project_id: id(1), created_by_pro_user: OTHER, status: 'open', total: '100.00', expires_at: ahead(20), inputs, missing: [], lines: [], created_at: ago(1), updated_at: ago(1) })
  const rep = await getPipeline(viewer('sales_rep', REP))
  assert.equal(rep.projects.find((p) => p.name === 'Smith RV roof').teammateQuotes, 1)
  assert.ok(!rep.quotes.some((q) => q.number === 'Q-308'), 'and nothing else about it')
  const owner = await getPipeline(viewer('owner', OWNER))
  assert.equal(owner.projects.find((p) => p.name === 'Smith RV roof').teammateQuotes, 0, 'a role that sees every quote just sees it')
  assert.ok(owner.quotes.some((q) => q.number === 'Q-308'))
})

test('operations see every company quote so they can order it, but can\'t make quotes', async () => {
  world()
  const data = await getPipeline(viewer('operations', OPS))
  assert.equal(data.quotes.length, 4)
  assert.deepEqual(data.can, { createQuote: false, order: true, editProjects: true, customers: true })
})

test('Mine narrows a whole-company role to what is theirs, and a quoted job whose quote is someone else\'s still shows', async () => {
  world()
  const data = await getPipeline(viewer('sales_manager', OTHER))
  const mine = shared.arrangePipeline(data, true)
  assert.deepEqual(mine.leads.map((p) => p.name), ['Jones barn'])
  assert.deepEqual(mine.quotes.map((q) => q.number), ['Q-302'])
  assert.deepEqual(mine.quoted.items.map((p) => p.name), ['Park shop'])
  const everyone = shared.arrangePipeline(data, false)
  assert.equal(everyone.leads.length, 2)
  // The manager's own quoted job with a quote made by someone else: under Mine it has no quote shown, so it shows itself.
  data.projects.find((p) => p.name === 'Lee RV').mine = true
  assert.deepEqual(shared.arrangePipeline(data, true).quoted.items.map((p) => p.name).sort(), ['Lee RV', 'Park shop'])
})

// ─── Admin: one contractor ───────────────────────────────────────────────

test('the contractor record shows their leads, the requests they haven\'t opened and the open leads we referred, oldest waiting first', async () => {
  const db = world()
  const before = snapshot(db)
  const p = await getContractorPipeline(US)
  assert.equal(p.referralsReady, true)
  assert.equal(p.hasPortal, true)
  assert.deepEqual(
    p.leads.map((l) => [l.kind, l.name]),
    [
      ['request', 'New Requester'],
      ['referral', 'Referred Rita'],
      ['project', 'Smith RV roof'],
      ['project', 'Jones barn'],
    ],
  )
  assert.equal(p.leads[0].contact, '555-0202 · new@example.com')
  assert.deepEqual(p.quotes.map((q) => [q.number, q.state]), [['Q-301', 'ready'], ['Q-303', 'checkout'], ['Q-302', 'ready'], ['Q-304', 'expired']])
  assert.equal(p.quotes.find((q) => q.number === 'Q-303').byStaff, true)
  assert.deepEqual(p.quoted.map((j) => j.name), ['Park shop'])
  assert.deepEqual(p.jobs.map((j) => j.name).sort(), ['Done lately', 'Installing RV', 'Won warehouse'])
  assert.equal(p.jobs.find((j) => j.name === 'Won warehouse').assigneeName, 'Mona Manager')
  assert.deepEqual(p.lastActivity, { at: db.tables.contractor_activity[1].at, who: 'Rex Rep', summary: 'Rex Rep refreshed prices on Q-301' }, 'staff in View as and the website don\'t count')
  assert.equal(snapshot(db), before)
})

test('the record\'s finished jobs are the ones completed in the dates picked; without dates, the last 60 days', async () => {
  world()
  const names = (p) => p.jobs.filter((j) => j.stage === 'complete').map((j) => j.name)
  assert.deepEqual(names(await getContractorPipeline(US)), ['Done lately'])
  // Dates around the old job only: that's the one listed, however long ago.
  const old = await getContractorPipeline(US, undefined, { from: dateIn(-205), to: dateIn(-195) })
  assert.deepEqual(names(old), ['Done long ago'])
  assert.deepEqual(old.done, { from: dateIn(-205), to: dateIn(-195) })
  // Dates with no job finished in them list none, and the open jobs stay whatever the dates.
  const none = await getContractorPipeline(US, undefined, { from: dateIn(-3), to: dateIn(0) })
  assert.deepEqual(names(none), [])
  assert.deepEqual(none.jobs.map((j) => j.name).sort(), ['Installing RV', 'Won warehouse'])
})

test('before migration 058 the record leaves referrals out, says so, and still works', async () => {
  const db = world()
  // PostgREST's answer for a column that isn't there yet.
  db.hooks.before.push(({ table, query }) => {
    if (table === 'leads' && String(query.columns ?? '').includes('referred_contractor_id')) query.failWith = { code: '42703', message: 'column leads.referred_contractor_id does not exist' }
  })
  const p = await getContractorPipeline(US)
  assert.equal(p.referralsReady, false)
  assert.deepEqual(p.leads.map((l) => l.kind).sort(), ['project', 'project', 'request'])
  clearAdminCache()
  const list = await getPipelineSummaries()
  assert.equal(list.referralsReady, false)
  assert.equal(list.byContractor.get(US).referredLeads, 0)
})

test('staff open a contractor\'s quote in the admin only where the Quotes page lets them; a Sales rep, only their own', () => {
  const theirs = { repId: 'rep-amber', audience: 'contractor' }
  const bobs = { repId: 'rep-bob', audience: 'contractor' }
  const nobodys = { repId: null, audience: 'contractor' }
  assert.equal(adminOpensQuote({ role: 'admin', canQuotes: true, repId: null }, bobs), true)
  assert.equal(adminOpensQuote({ role: 'staff', canQuotes: false, repId: null }, bobs), false, 'no Quotes section')
  assert.equal(adminOpensQuote({ role: 'sales_rep', canQuotes: true, repId: 'rep-amber' }, theirs), true)
  assert.equal(adminOpensQuote({ role: 'sales_rep', canQuotes: true, repId: 'rep-amber' }, bobs), false, 'another rep\'s quote opens through View as instead')
  assert.equal(adminOpensQuote({ role: 'sales_rep', canQuotes: true, repId: 'rep-amber' }, nobodys), false, 'a contractor quote with no rep isn\'t on a rep\'s Quotes page either')
})

test('a request from one contractor\'s page that staff referred to another counts for both; old unopened requests stop counting', async () => {
  const db = world()
  // From THEM's page, not opened, then referred by staff to US.
  db.tables.leads.push({ id: id(207), contractor_id: THEM, referred_contractor_id: US, referred_at: ago(1), name: 'Moved Over', status: 'contacted', created_at: ago(4) })
  // A request from 90 days ago that THEM never opened.
  db.tables.leads.push({ id: id(208), contractor_id: THEM, name: 'Long Ago', status: 'new', created_at: ago(90) })
  const { byContractor } = await getPipelineSummaries()
  assert.equal(byContractor.get(US).referredLeads, 2, 'Rita and the one moved over')
  assert.equal(byContractor.get(THEM).openLeads, 3, 'their lead project, their own request, and the moved one; not the 90-day-old one')
  const us = await getContractorPipeline(US)
  assert.ok(us.leads.some((l) => l.kind === 'referral' && l.name === 'Moved Over'))
  const them = await getContractorPipeline(THEM)
  assert.deepEqual(them.leads.filter((l) => l.kind === 'request').map((l) => l.name).sort(), ['Moved Over', 'Their Requester'])
  assert.equal(them.hasPortal, false, 'nobody on their team can sign in')
})

test('a referral the contractor already has as a project counts once, as the project; a request that was never emailed says so', async () => {
  const db = world()
  // Staff referred Sam Smith's lead to US, but US had already opened it from their page (project 1, lead 201).
  Object.assign(db.tables.leads.find((l) => l.id === id(201)), { referred_contractor_id: US, referred_at: ago(1), contractor_notified_at: ago(5) })
  const { byContractor } = await getPipelineSummaries()
  assert.deepEqual([byContractor.get(US).openLeads, byContractor.get(US).referredLeads], [4, 1], 'unchanged: Sam counts once, as the project')
  const p = await getContractorPipeline(US)
  assert.deepEqual(p.leads.filter((l) => l.name === 'Sam Smith' || l.name === 'Smith RV roof').map((l) => l.kind), ['project'])
  const request = p.leads.find((l) => l.kind === 'request')
  assert.equal(request.emailed, false, 'New Requester was never emailed (no contractor_notified_at)')
  db.tables.leads.find((l) => l.id === id(202)).contractor_notified_at = ago(19)
  assert.equal((await getContractorPipeline(US)).leads.find((l) => l.kind === 'request').emailed, true)
})

// ─── Admin: every contractor ─────────────────────────────────────────────

test('the Contractors list gets each contractor\'s open leads, open quote value and last activity', async () => {
  const db = world()
  const { byContractor, referralsReady } = await getPipelineSummaries()
  assert.equal(referralsReady, true)
  const us = byContractor.get(US)
  assert.deepEqual(
    { leads: us.openLeads, referred: us.referredLeads, quotes: us.openQuotes, value: us.openQuoteValue, quoted: us.quotedProjects },
    { leads: 4, referred: 1, quotes: 4, value: 10000, quoted: 1 },
    '2 lead projects, 1 unopened request, 1 open referral; Lee RV has a quote, Park shop doesn\'t',
  )
  assert.equal(openCount(us), 9)
  assert.equal(us.lastActivityAt, db.tables.contractor_activity[1].at, 'their sales rep\'s action; staff in View as and the website don\'t count')
  const them = byContractor.get(THEM)
  assert.deepEqual([them.openLeads, them.openQuotes, them.openQuoteValue], [2, 1, 700])
  // Gone quiet at 14 days: their last team action was 18 days ago, and their oldest open item is older still, so 18.
  const idle = shared.idleDays({ open: openCount(us), lastActivityAt: us.lastActivityAt, oldestOpenAt: us.oldestOpenAt }, Date.now())
  assert.equal(idle, 18)
  assert.equal(shared.isQuiet({ open: openCount(us), lastActivityAt: us.lastActivityAt, oldestOpenAt: us.oldestOpenAt }, 30, Date.now()), false)
})

// ─── Demand for Thermo ───────────────────────────────────────────────────

test('demand adds up open contractor quotes by product and size, with when they\'re likely to order', async () => {
  world()
  const lines = await getDemandLines()
  assert.deepEqual([...new Set(lines.map((l) => l.quoteNumber))].sort(), ['Q-301', 'Q-302', 'Q-303', 'Q-304', 'Q-307'], 'every contractor\'s open quotes, none ordered or lost')
  const q302 = lines.find((l) => l.quoteNumber === 'Q-302')
  assert.deepEqual([q302.bucket, q302.gallons, q302.contractorName], ['won', 275, 'Us Roofing'], 'a won job could order any day')
  assert.equal(lines.find((l) => l.quoteNumber === 'Q-304').bucket, 'unknown', 'a price that ran out with no date')
  assert.equal(lines.find((l) => l.quoteNumber === 'Q-303').bucket, 'week', 'the held price ends within 7 days')
  const rows = demandRows(lines)
  assert.deepEqual(
    rows.map((r) => [r.product, r.variant, r.quotes, r.quantity, r.gallons]),
    [
      ['Crazy Seal', 'White / 275 Gallon Tote', 1, 1, 275],
      ['Crazy Seal', 'White / 5 Gallon', 2, 6, 30],
      ['Crazy Seal', 'Gray / 3 Gallon', 1, 2, 6],
      ['Crazy Seal', 'White / 1 Gallon', 1, 5, 5],
      ['Seam tape', '50 ft', 1, 2, null],
    ],
  )
  assert.equal(rows.find((r) => r.variant === '50 ft').byBucket.week, 2, 'tape counts in units')
  const now = Date.now()
  assert.equal(closeBucket({ projectStage: 'quoted', projectClose: dateIn(20), expiresAt: ahead(2), state: 'ready' }, now).bucket, 'month', 'the job\'s own date beats the held price')
  assert.equal(closeBucket({ projectStage: null, projectClose: null, expiresAt: ahead(24 * 45), state: 'ready' }, now).bucket, 'later')
  assert.equal(closeBucket({ projectStage: 'quoted', projectClose: dateIn(-60), expiresAt: ago(50), state: 'expired' }, now).bucket, 'unknown', 'a close date that passed says nothing')
  assert.equal(closeBucket({ projectStage: 'quoted', projectClose: dateIn(-2), expiresAt: ahead(5), state: 'ready' }, now).bucket, 'week', 'a passed close date falls back to the held price')
})

test('demand leaves out quotes whose price ran out more than 30 days ago, unless the job is won', async () => {
  const db = world()
  db.tables.quotes.push(
    { id: id(309), number: 'Q-309', contractor_id: US, project_id: null, created_by_pro_user: REP, status: 'open', total: '50.00', expires_at: ago(45), inputs, missing: [], lines: [line('Crazy Seal', 'White / 5 Gallon', 1, 50)], created_at: ago(50), updated_at: ago(50) },
    { id: id(310), number: 'Q-310', contractor_id: US, project_id: id(5), created_by_pro_user: OTHER, status: 'open', total: '60.00', expires_at: ago(45), inputs, missing: [], lines: [line('Crazy Seal', 'White / 5 Gallon', 1, 60)], created_at: ago(50), updated_at: ago(50) },
  )
  const numbers = new Set((await getDemandLines()).map((l) => l.quoteNumber))
  assert.ok(!numbers.has('Q-309'), 'long expired')
  assert.ok(numbers.has('Q-310'), 'long expired, but the job is won')
  assert.ok(numbers.has('Q-304'), 'expired 4 days ago still counts')
})

test('Open portal\'s starting page must be a plain portal path: encoded dots and slashes are refused', () => {
  assert.equal(safePortalNext('/portal/pipeline/'), '/portal/pipeline/')
  assert.equal(safePortalNext('/portal/quotes/?q=a%2Fb'), '/portal/quotes/?q=a%2Fb', 'only the path is checked')
  for (const bad of ['/portal/%2e%2e/portal/admin/users/', '/portal/%2E%2E/%2e%2e/api/admin/x', '/portal/a%2fb/', '/portal/a%5Cb/', '/portal/admin/', '/portal/./admin/', '/portal/quotes/./x/']) assert.equal(safePortalNext(bad), null, bad)
})

test('the demand CSV is for staff with Contractors only, and a cell can\'t run as a formula', async () => {
  const db = world({
    staff: [
      { id: 'staff-dev', auth_user_id: 'auth-dev', name: 'Dev', email: 'dev@crazyseal.com', role: 'developer', is_active: true },
      { id: 'staff-mkt', auth_user_id: 'auth-mkt', name: 'Mark', email: 'mark@crazyseal.com', role: 'staff', is_active: true },
    ],
    admin_role_permissions: [{ role: 'staff', section: 'contractors', allowed: false }],
    admin_access_log: [],
  })
  db.tables.contractors[0].company = '=HYPERLINK("http://x")'
  const before = snapshot(db)
  globalThis.__cs.staffUserId = null
  assert.equal((await demandCsv()).status, 401)
  globalThis.__cs.staffUserId = 'auth-mkt'
  clearAdminCache()
  assert.equal((await demandCsv()).status, 403)
  globalThis.__cs.staffUserId = 'auth-dev'
  clearAdminCache()
  const res = await demandCsv()
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-type'), /text\/csv/)
  assert.match(res.headers.get('content-disposition'), /attachment; filename="crazy-seal-contractor-demand-\d{4}-\d{2}-\d{2}\.csv"/)
  const text = await res.text()
  const [head, ...rows] = text.replace(/^﻿/, '').trim().split('\r\n')
  assert.equal(head, 'Contractor,Quote,Quote status,Job stage,When,Expected close,Product,Size,Quantity,Gallons,Amount')
  assert.equal(rows.length, 6)
  assert.ok(rows.some((r) => r.startsWith('"\'=HYPERLINK(""http://x"")",Q-30')), 'the formula is shown as text')
  assert.ok(!text.includes('123'), 'no costs')
  assert.equal(snapshot(db).replace(/"admin_access_log":\[[^\]]*\]/, ''), before.replace(/"admin_access_log":\[[^\]]*\]/, ''))
})
