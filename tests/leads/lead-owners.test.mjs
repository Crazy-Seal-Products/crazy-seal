// Lead owners (migration 058, brief 2 of the 2026-12-08 meeting): Sales reps claim leads, admins
// assign them, the board moves them between stages, and every change is enforced on the server.
// The SQL functions are played in memory below the way supabase/migrations/058_lead_owners.sql
// writes them; scripts/test-migrations.mjs runs the real ones against Postgres, two reps at once.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, post, runAfter, mail, fakeFunctions } from '../helpers.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'publishable'
delete process.env.PORTAL_ADMIN_USERS
delete process.env.ZOHO_CLIENT_ID

const actions = await import('@/lib/portal/admin/lead-actions')
const { getLeads, getLead } = await import('@/lib/portal/admin/leads')
const { hotFlags, describeLeadEvent, leadSource, ageLabel, initials, statusOptions, isClosedStatus, applicationStatusOptions, quoteValue } = await import('@/lib/portal/admin/lead-stages')
const { claimStaffQuoteLead } = await import('@/lib/leads/staff-quote-lead')
const { newLeadAlertRecipients, newLeadAlertJobs } = await import('@/lib/leads/alerts')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')
const { POST: leadForm } = await import('@/app/api/leads/route')
const { GET: leadChanges } = await import('@/app/api/admin/leads/changes/route')
const { salesReps } = await import('@/lib/portal/admin/lead-owners')

const LEAD = '11111111-1111-4111-8111-111111111111'
const LEAD2 = '22222222-2222-4222-8222-222222222222'
const MIKE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const AMBER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
const JORDAN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3'
const TINA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4'
const OLD = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5'
const ACME = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1'

const STAFF = [
  { id: MIKE, auth_user_id: 'auth-mike', name: 'Mike Ward', email: 'mike@crazyseal.com', role: 'sales_rep', is_active: true },
  { id: AMBER, auth_user_id: 'auth-amber', name: 'Amber Zep', email: 'amber@crazyseal.com', role: 'sales_rep', is_active: true },
  { id: JORDAN, auth_user_id: 'auth-jordan', name: 'Jordan', email: 'jordan@crazyseal.com', role: 'admin', is_active: true },
  { id: TINA, auth_user_id: 'auth-tina', name: 'Tina', email: 'tina@crazyseal.com', role: 'staff', is_active: true },
  { id: OLD, auth_user_id: 'auth-old', name: 'Old Rep', email: 'old@crazyseal.com', role: 'sales_rep', is_active: false },
]

const lead = (extra = {}) => ({
  id: LEAD, created_at: new Date(Date.now() - 3 * 3_600_000).toISOString(), name: 'Dana Lopez', email: 'dana@example.com', phone: '555-0199', lead_type: 'quote', status: 'new',
  source_page: '/quote/', message: 'Quote builder: 32 ft RV.', contractor_id: null, zoho_lead_id: null,
  owner_staff_id: null, claimed_at: null, owner_notice_at: null, referred_contractor_id: null, referred_at: null, status_changed_at: null, ...extra,
})

// ─── 058's functions, in memory ───

const ref = (db, id) => {
  const s = id && db.rows('staff').find((x) => x.id === id)
  return s ? { id: s.id, name: s.name || s.email } : null
}
const rep = (db, id) => {
  const s = db.rows('staff').find((x) => x.id === id && x.is_active === true && String(x.role ?? '').trim().toLowerCase() === 'sales_rep')
  return s ? { id: s.id, name: s.name || s.email } : null
}
const event = (db, row) => {
  const e = { id: db.rows('lead_events').length + 1, at: new Date().toISOString(), ...row }
  db.rows('lead_events').push(e)
  return e
}
const leadFunctions = {
  lead_set_owner: ({ p_lead, p_action, p_to, p_expect, p_actor }, db) => {
    const l = db.rows('leads').find((r) => r.id === p_lead)
    if (!l) return { ok: false, reason: 'not_found' }
    const me = p_actor?.staff_id ?? null
    const cur = ref(db, l.owner_staff_id)
    const now = new Date().toISOString()
    let kind
    let target = null
    if (p_action === 'claim') {
      if (!me || p_to !== me) throw new Error('lead_set_owner: a claim is for the person claiming')
      if (l.owner_staff_id === me) return { ok: true, kind: 'none', owner: cur, claimed_at: l.claimed_at }
      if (l.owner_staff_id) return { ok: false, reason: 'taken', owner: cur, claimed_at: l.claimed_at }
      target = rep(db, p_to)
      if (!target) return { ok: false, reason: 'not_rep', owner: cur }
      kind = 'claim'
      Object.assign(l, { owner_staff_id: p_to, claimed_at: now, owner_notice_at: null })
    } else if (p_action === 'release') {
      if (!me || l.owner_staff_id !== me) return { ok: false, reason: 'not_yours', owner: cur, claimed_at: l.claimed_at }
      kind = 'release'
      Object.assign(l, { owner_staff_id: null, claimed_at: null, owner_notice_at: null })
    } else {
      if ((l.owner_staff_id ?? null) !== (p_expect ?? null)) return { ok: false, reason: 'changed', owner: cur, claimed_at: l.claimed_at }
      if ((p_to ?? null) === (l.owner_staff_id ?? null)) return { ok: true, kind: 'none', owner: cur }
      if (!p_to) {
        kind = 'unassign'
        Object.assign(l, { owner_staff_id: null, claimed_at: null, owner_notice_at: null })
      } else {
        target = rep(db, p_to)
        if (!target) return { ok: false, reason: 'not_rep', owner: cur }
        kind = l.owner_staff_id ? 'reassign' : 'assign'
        Object.assign(l, { owner_staff_id: p_to, claimed_at: now, owner_notice_at: p_to !== me ? now : null })
      }
    }
    const e = event(db, { lead_id: p_lead, kind, actor_email: p_actor.email, actor_name: p_actor.name, from_staff_id: cur?.id ?? null, from_name: cur?.name ?? null, to_staff_id: target?.id ?? null, to_name: target?.name ?? null })
    return { ok: true, kind, owner: target, previous: cur, claimed_at: target ? now : null, event_id: e.id }
  },
  lead_set_status: ({ p_lead, p_status, p_actor, p_rep = null, p_only_business = false }, db) => {
    if (!['new', 'contacted', 'qualified', 'quoted', 'won', 'lost', 'closed', 'spam'].includes(p_status)) throw Object.assign(new Error('violates check constraint "leads_status_check"'), { code: '23514' })
    const l = db.rows('leads').find((r) => r.id === p_lead)
    if (!l || (p_only_business && l.lead_type !== 'business')) return { ok: false, reason: 'not_found' }
    if (p_rep && l.owner_staff_id && l.owner_staff_id !== p_rep) return { ok: false, reason: 'not_yours', owner: ref(db, l.owner_staff_id) }
    if (l.status === p_status) return { ok: true, unchanged: true }
    const from = l.status
    Object.assign(l, { status: p_status, status_changed_at: new Date().toISOString() })
    event(db, { lead_id: p_lead, kind: 'status', actor_email: p_actor.email, actor_name: p_actor.name, detail: { from, to: p_status } })
    return { ok: true, status: p_status, previous: from }
  },
  lead_mark_called: ({ p_lead, p_actor, p_rep = null }, db) => {
    const l = db.rows('leads').find((r) => r.id === p_lead)
    if (!l) return { ok: false, reason: 'not_found' }
    if (p_rep && l.owner_staff_id && l.owner_staff_id !== p_rep) return { ok: false, reason: 'not_yours', owner: ref(db, l.owner_staff_id) }
    l.called_at = new Date().toISOString()
    event(db, { lead_id: p_lead, kind: 'called', actor_email: p_actor.email, actor_name: p_actor.name })
    return { ok: true }
  },
  lead_set_referral: ({ p_lead, p_contractor, p_actor, p_rep = null }, db) => {
    const l = db.rows('leads').find((r) => r.id === p_lead)
    if (!l) return { ok: false, reason: 'not_found' }
    if (p_rep && l.owner_staff_id && l.owner_staff_id !== p_rep) return { ok: false, reason: 'not_yours', owner: ref(db, l.owner_staff_id) }
    const c = p_contractor ? db.rows('contractors').find((x) => x.id === p_contractor) : null
    if (p_contractor && !c) return { ok: false, reason: 'no_contractor' }
    Object.assign(l, { referred_contractor_id: p_contractor, referred_at: p_contractor ? new Date().toISOString() : null })
    event(db, { lead_id: p_lead, kind: 'referral', actor_email: p_actor.email, actor_name: p_actor.name, detail: { to: p_contractor, to_name: c?.company ?? null } })
    return { ok: true, to_name: c?.company ?? null }
  },
}

function world({ leads = [lead()], settings = null, migrated = true, quotes = [] } = {}) {
  resetLocalRateLimits()
  clearAdminCache()
  const db = setup({
    tables: {
      staff: structuredClone(STAFF),
      admin_role_permissions: [],
      admin_access_log: [],
      leads: structuredClone(leads),
      lead_events: [],
      lead_settings: settings ? [{ id: true, ...settings }] : [],
      admin_preferences: [],
      quotes,
      quote_events: [],
      contractors: [{ id: ACME, company: 'Acme Roofing', first_name: 'Al', last_name: 'Acme', email: 'al@acme.test' }],
      shopify_customers: [],
      outbox: [],
      visitors: [],
      sessions: [],
      journey_events: [],
    },
    unique: { outbox: [['dedupe_key']] },
    functions: migrated ? { ...fakeFunctions(), ...leadFunctions } : fakeFunctions(),
  })
  return db
}
const signIn = (who) => {
  clearAdminCache()
  globalThis.__cs.staffUserId = `auth-${who}`
}
const row = (db, id = LEAD) => db.tables.leads.find((l) => l.id === id)

// ─── Claiming ───

test('Mike claims a lead; Amber then sees it is his and cannot claim it', async () => {
  const db = world()
  signIn('mike')
  const mine = await actions.claimLead(LEAD)
  assert.equal(mine.ok, true, JSON.stringify(mine))
  assert.equal(row(db).owner_staff_id, MIKE)
  assert.ok(row(db).claimed_at)
  assert.deepEqual(db.tables.lead_events.map((e) => [e.kind, e.actor_name, e.to_name]), [['claim', 'Mike Ward', 'Mike Ward']])

  signIn('amber')
  const seen = await getLeads({ type: 'all', status: 'open', source: 'all', owner: 'all', hot: false, page: 1, board: null, me: AMBER })
  assert.equal(seen.rows[0].owner.name, 'Mike Ward')
  assert.equal(seen.rows[0].owner.initials, 'MW')
  const hers = await actions.claimLead(LEAD)
  assert.equal(hers.ok, false)
  assert.equal(hers.error, 'This lead went to Mike Ward just now.')
  assert.equal(row(db).owner_staff_id, MIKE, 'still Mike’s')
  assert.equal(db.tables.lead_events.length, 1, 'a refused claim writes no history')
})

test('Mike’s claim lands between Amber loading the page and pressing Claim: hers is refused and says who has it', async () => {
  // (Two sessions claiming at the very same moment are played against Postgres itself in
  // scripts/test-migrations.mjs: one wins, the other is told.)
  const db = world()
  signIn('amber')
  let landed = false
  db.hooks.before.push(({ table }) => {
    if (table !== 'rpc:lead_set_owner' || landed) return
    landed = true
    leadFunctions.lead_set_owner({ p_lead: LEAD, p_action: 'claim', p_to: MIKE, p_expect: null, p_actor: { email: 'mike@crazyseal.com', name: 'Mike Ward', staff_id: MIKE } }, db)
  })
  const hers = await actions.claimLead(LEAD)
  assert.equal(hers.ok, false)
  assert.equal(hers.error, 'This lead went to Mike Ward just now.')
  assert.equal(row(db).owner_staff_id, MIKE)
  assert.equal(db.tables.lead_events.filter((e) => e.kind === 'claim').length, 1)
  assert.ok(globalThis.__cs.revalidated?.length, 'her page is refreshed to show it is Mike’s')
})

test('a rep releases their own lead; nobody else can release it', async () => {
  const db = world({ leads: [lead({ owner_staff_id: MIKE, claimed_at: new Date().toISOString() })] })
  signIn('amber')
  const notHers = await actions.releaseLead(LEAD)
  assert.equal(notHers.ok, false)
  assert.match(notHers.error, /Mike Ward’s lead/)
  signIn('mike')
  assert.equal((await actions.releaseLead(LEAD)).ok, true)
  assert.equal(row(db).owner_staff_id, null)
  assert.equal(db.tables.lead_events.at(-1).kind, 'release')
})

test('only Sales reps claim; admins and staff are refused on the server, whatever the page showed', async () => {
  const db = world()
  signIn('jordan')
  assert.match((await actions.claimLead(LEAD)).error, /Only Sales reps claim leads/)
  signIn('tina')
  assert.match((await actions.claimLead(LEAD)).error, /Only Sales reps claim leads/)
  assert.equal(row(db).owner_staff_id, null)
})

// ─── Assigning ───

test('an admin assigns and reassigns a lead from a dropdown of active reps; reps cannot', async () => {
  const db = world({ leads: [lead({ owner_staff_id: MIKE, claimed_at: new Date().toISOString() })] })
  signIn('amber')
  assert.match((await actions.assignLead(LEAD, AMBER, MIKE)).error, /Only admins assign leads/, 'a rep can’t take over Mike’s lead')
  signIn('tina')
  assert.match((await actions.assignLead(LEAD, AMBER, MIKE)).error, /Only admins assign leads/)
  assert.equal(row(db).owner_staff_id, MIKE)

  signIn('jordan')
  const moved = await actions.assignLead(LEAD, AMBER, MIKE)
  assert.equal(moved.ok, true, JSON.stringify(moved))
  assert.equal(moved.message, 'Assigned to Amber Zep')
  assert.equal(row(db).owner_staff_id, AMBER)
  assert.ok(row(db).owner_notice_at, 'Amber is told in the app')
  const line = db.tables.lead_events.at(-1)
  assert.deepEqual([line.kind, line.actor_name, line.from_name, line.to_name], ['reassign', 'Jordan', 'Mike Ward', 'Amber Zep'])

  assert.match((await actions.assignLead(LEAD, OLD, AMBER)).error, /active Sales rep/, 'not to a rep whose login is off')
  assert.match((await actions.assignLead(LEAD, JORDAN, AMBER)).error, /active Sales rep/, 'not to an admin')
  const stale = await actions.assignLead(LEAD, MIKE, null)
  assert.match(stale.error, /^This lead went to Amber Zep just now. Look again/, 'a page that still showed it unclaimed is told who has it')
  assert.equal((await actions.assignLead(LEAD, null, AMBER)).message, 'Unassigned')
  assert.equal(row(db).owner_staff_id, null)
})

test('Amber sees the assignment in the app, and opening the lead clears it', async () => {
  const db = world()
  signIn('jordan')
  await actions.assignLead(LEAD, AMBER, null)
  signIn('amber')
  const list = await getLeads({ type: 'all', status: 'open', source: 'all', owner: 'mine_open', hot: false, page: 1, board: null, me: AMBER })
  assert.equal(list.notices.length, 1)
  assert.equal(list.rows[0].notice, true)
  const { countLeadNotices } = await import('@/lib/portal/admin/leads')
  assert.equal(await countLeadNotices(AMBER), 1)
  signIn('mike')
  assert.equal((await actions.markLeadSeen(LEAD)).ok, true)
  assert.ok(row(db).owner_notice_at, 'someone else opening it changes nothing')
  signIn('amber')
  await actions.markLeadSeen(LEAD)
  assert.equal(row(db).owner_notice_at, null)
})

test('the assignment email goes to the rep only when an admin turned it on, and never to the customer', async () => {
  let db = world()
  signIn('jordan')
  await actions.assignLead(LEAD, AMBER, null)
  await runAfter()
  assert.equal(db.tables.outbox.length, 0, 'off by default')

  db = world({ settings: { assign_email: true, alert_channel: 'email' } })
  signIn('jordan')
  await actions.assignLead(LEAD, AMBER, null)
  await runAfter()
  assert.deepEqual(db.tables.outbox.map((r) => r.topic), ['lead.assigned'])
  const sent = mail().find((m) => m.to === 'amber@crazyseal.com' || m.to?.includes?.('amber@crazyseal.com'))
  assert.ok(sent, 'emailed to Amber')
  assert.match(sent.subject, /Jordan assigned you a lead: Dana Lopez/)
  assert.ok(!mail().some((m) => String(m.to).includes('dana@example.com')), 'the customer is never emailed')
})

// ─── Status, the board and referrals ───

test('status: a rep moves their own or unclaimed leads, not another rep’s; each move is in the history', async () => {
  const db = world({ leads: [lead({ owner_staff_id: MIKE }), lead({ id: LEAD2, name: 'Pat Doe', owner_staff_id: null })] })
  signIn('amber')
  const refused = await actions.setLeadStatus(LEAD, 'contacted')
  assert.match(refused.error, /This is Mike Ward’s lead/)
  assert.equal(row(db).status, 'new')
  assert.equal((await actions.setLeadStatus(LEAD2, 'contacted')).ok, true, 'an unclaimed lead is anyone’s to move')
  signIn('mike')
  const won = await actions.setLeadStatus(LEAD, 'won')
  assert.equal(won.ok, true)
  assert.equal(won.message, 'Moved to Won')
  // Undo on the board is the same call back.
  assert.equal((await actions.setLeadStatus(LEAD, 'new')).ok, true)
  assert.deepEqual(db.tables.lead_events.filter((e) => e.lead_id === LEAD).map((e) => `${e.detail.from}>${e.detail.to}`), ['new>won', 'won>new'])
  signIn('jordan')
  assert.equal((await actions.setLeadStatus(LEAD, 'qualified')).ok, true, 'an admin moves anyone’s')
  assert.equal((await actions.setLeadStatus(LEAD, 'maybe')).ok, false)
})

test('referred to contractor: saved with a history line, its own column, and shown on the lead', async () => {
  const db = world({ leads: [lead({ owner_staff_id: MIKE })] })
  signIn('amber')
  assert.match((await actions.setLeadReferral(LEAD, ACME)).error, /Mike Ward’s lead/)
  signIn('mike')
  const r = await actions.setLeadReferral(LEAD, ACME)
  assert.equal(r.message, 'Referred to Acme Roofing')
  assert.equal(row(db).referred_contractor_id, ACME)
  assert.equal(row(db).contractor_id, null, 'contractor_id (the page a request came from) is untouched')
  const found = await getLead(LEAD)
  assert.deepEqual(found.referred, { id: ACME, name: 'Acme Roofing' })
  assert.equal(found.events[0].kind, 'referral')
})

test('the board: a column per stage with counts and quote totals; grouped by owner, a column per rep', async () => {
  const now = Date.now()
  world({
    leads: [
      lead({ owner_staff_id: MIKE }),
      lead({ id: LEAD2, name: 'Pat Doe', status: 'quoted', source_page: '/portal/admin/quotes/new/' }),
      lead({ id: '44444444-4444-4444-8444-444444444444', name: 'Lee Call', message: 'Quote builder: 30 ft RV.\n\nWants a sales rep to call.' }),
      lead({ id: '33333333-3333-4333-8333-333333333333', name: 'Spam Bot', status: 'spam', lead_type: 'contact', source_page: '/contact' }),
    ],
    settings: { hot_quote_over: 1000, hot_expiring_hours: 24, hot_wants_call: true },
    quotes: [
      { id: 'q1', lead_id: LEAD, number: 'Q-1', total: 1800, status: 'open', handoff: null, expires_at: new Date(now + 5 * 3_600_000).toISOString(), created_at: new Date(now - 3_600_000).toISOString() },
      { id: 'q2', lead_id: LEAD2, number: 'Q-2', total: 400, status: 'open', handoff: 'specialist', expires_at: new Date(now + 70 * 3_600_000).toISOString(), created_at: new Date(now - 3_600_000).toISOString() },
      { id: 'q3', lead_id: '44444444-4444-4444-8444-444444444444', number: 'Q-3', total: 9000, status: 'lost', handoff: null, expires_at: new Date(now - 3_600_000).toISOString(), created_at: new Date(now - 7_200_000).toISOString() },
    ],
  })
  const board = await getLeads({ type: 'all', status: 'open', source: 'all', owner: 'all', hot: false, page: 1, board: 'status', me: null })
  assert.deepEqual(board.columns.map((c) => c.key), ['new', 'contacted', 'qualified', 'quoted', 'won', 'lost', 'spam'], 'every stage, “Closed” only while old leads are in it')
  const col = Object.fromEntries(board.columns.map((c) => [c.key, c]))
  assert.equal(col.new.count, 2)
  assert.equal(col.new.value, 1800, 'a lost quote doesn’t count in the column’s total')
  assert.deepEqual(Object.fromEntries(col.new.items.map((i) => [i.name, i.hot])), { 'Dana Lopez': ['big', 'expiring'], 'Lee Call': ['call'] })
  assert.deepEqual(col.quoted.items[0].hot, [], 'asking for a call stops being hot once the lead has moved on from New')
  assert.equal(col.quoted.items[0].source, 'staff')
  assert.equal(col.spam.count, 1, 'the stage board shows closed stages too, whatever the status filter')
  assert.ok(col.lost.closed && !col.new.closed)

  const byOwner = await getLeads({ type: 'all', status: 'open', source: 'all', owner: 'all', hot: false, page: 1, board: 'owner', me: null })
  assert.deepEqual(byOwner.columns.map((c) => c.label), ['Unclaimed', 'Amber Zep', 'Mike Ward'], 'Unclaimed, then each active rep from the staff logins (not hard-coded)')
  assert.equal(byOwner.columns[0].count, 2, 'open leads only: spam is filtered out here')

  const minesBoard = await getLeads({ type: 'all', status: 'open', source: 'all', owner: 'mine_open', hot: false, page: 1, board: 'owner', me: MIKE })
  assert.deepEqual(minesBoard.columns.map((c) => c.label), ['Unclaimed', 'Mike Ward'], 'Mine + unclaimed by owner: no other rep’s column standing empty')
  const mine = await getLeads({ type: 'all', status: 'open', source: 'all', owner: 'mine_open', hot: false, page: 1, board: null, me: MIKE })
  assert.deepEqual(mine.scopeCounts, { mine_open: 3, mine: 1, unclaimed: 2, all: 3 })
  const hotOnly = await getLeads({ type: 'all', status: 'all', source: 'builder', owner: 'mine', hot: true, page: 1, board: null, me: MIKE })
  assert.deepEqual(hotOnly.rows.map((r) => r.name), ['Dana Lopez'], 'source, owner and hot filters')
})

test('each person’s board-or-list choice is saved with their login', async () => {
  const db = world()
  signIn('mike')
  assert.equal((await actions.saveLeadView('list', 'owner')).ok, true)
  assert.deepEqual(db.tables.admin_preferences.map((p) => [p.email, p.key, p.value]), [['mike@crazyseal.com', 'leads.view', { view: 'list', group: 'owner' }]])
  assert.equal((await actions.saveLeadView('kanban', 'owner')).ok, false)
})

test('settings: only admins change them, and text alerts can’t be picked yet', async () => {
  const db = world()
  const form = (extra = {}) => {
    const f = new FormData()
    for (const [k, v] of Object.entries({ hot_wants_call: 'on', hot_quote_over: '$5,000', hot_expiring_hours: '12', alerts_on: 'on', alert_leads: 'all', alert_channel: 'email', ...extra })) f.set(k, v)
    return f
  }
  signIn('mike')
  assert.equal((await actions.saveLeadSettings(null, form())).ok, false)
  signIn('jordan')
  assert.equal((await actions.saveLeadSettings(null, form({ alert_channel: 'text' }))).ok, false)
  assert.equal((await actions.saveLeadSettings(null, form({ hot_quote_over: '' }))).ok, false, 'an empty box isn’t read as 0')
  const refused = await actions.saveLeadSettings(null, form({ hot_expiring_hours: '1.5' }))
  assert.equal(refused.ok, false)
  assert.equal(refused.values.hot_expiring_hours, '1.5', 'what was typed comes back, so the form shows it again')
  assert.equal((await actions.saveLeadSettings(null, form())).ok, true)
  assert.deepEqual(
    (({ hot_quote_over, hot_expiring_hours, alerts_on, alert_leads, assign_email }) => ({ hot_quote_over, hot_expiring_hours, alerts_on, alert_leads, assign_email }))(db.tables.lead_settings[0]),
    { hot_quote_over: 5000, hot_expiring_hours: 12, alerts_on: true, alert_leads: 'all', assign_email: false },
  )
})

// ─── The staff quote builder's lead ───

test('a quote a rep builds in the staff builder claims its lead for them and moves it to Quoted, with history', async () => {
  const db = world({ leads: [lead({ source_page: '/portal/admin/quotes/new/' }), lead({ id: LEAD2, name: 'Other caller' })] })
  signIn('mike')
  await claimStaffQuoteLead(LEAD, { email: 'mike@crazyseal.com', name: 'Mike Ward', role: 'sales_rep', via: 'staff' })
  assert.equal(row(db).owner_staff_id, MIKE)
  assert.equal(row(db).status, 'quoted')
  assert.deepEqual(db.tables.lead_events.map((e) => describeLeadEvent({ kind: e.kind, actorName: e.actor_name, actorEmail: e.actor_email, fromName: e.from_name ?? null, toName: e.to_name ?? null, detail: e.detail ?? null })), [
    'Mike Ward claimed it',
    'Mike Ward moved it from New to Quoted',
  ])

  signIn('jordan')
  await claimStaffQuoteLead(LEAD2, { email: 'jordan@crazyseal.com', name: 'Jordan', role: 'admin', via: 'staff' })
  assert.equal(row(db, LEAD2).owner_staff_id, null, 'an admin’s quote isn’t claimed for them (only reps own leads)')
  assert.equal(row(db, LEAD2).status, 'quoted')
})

test('the staff builder’s claim never fails the quote: another rep’s lead stays theirs, and before 058 nothing happens', async () => {
  let db = world({ leads: [lead({ owner_staff_id: AMBER })] })
  signIn('mike')
  await claimStaffQuoteLead(LEAD, { email: 'mike@crazyseal.com', name: 'Mike Ward', role: 'sales_rep', via: 'staff' })
  assert.equal(row(db).owner_staff_id, AMBER)

  db = world({ migrated: false })
  signIn('mike')
  await assert.doesNotReject(claimStaffQuoteLead(LEAD, { email: 'mike@crazyseal.com', name: 'Mike Ward', role: 'sales_rep', via: 'staff' }))
  assert.equal(row(db).status, 'new')
  assert.equal(db.tables.lead_events.length, 0)
})

test('before migration 058: claiming says it is waiting, and status still saves the old way', async () => {
  const db = world({ migrated: false })
  signIn('mike')
  assert.match((await actions.claimLead(LEAD)).error, /hasn’t been applied yet/)
  assert.equal((await actions.setLeadStatus(LEAD, 'contacted')).ok, true, 'the old plain update')
  assert.equal(row(db).status, 'contacted')
})

// ─── New-lead alerts ───

test('new-lead alerts: none until an admin turns them on; then one email per active Sales rep', async () => {
  world()
  assert.deepEqual(await newLeadAlertRecipients('quote'), [], 'off by default')
  world({ settings: { alerts_on: true, alert_leads: 'quote', alert_channel: 'email' } })
  const to = await newLeadAlertRecipients('quote')
  assert.deepEqual(to.map((r) => r.email).sort(), ['amber@crazyseal.com', 'mike@crazyseal.com'], 'active reps only: not the turned-off rep, not admins')
  assert.deepEqual(await newLeadAlertRecipients('contact'), [], '“quote leads only” skips contact messages')
  world({ settings: { alerts_on: true, alert_leads: 'all', alert_channel: 'text' } })
  assert.deepEqual(await newLeadAlertRecipients('quote'), [], 'texting isn’t built: nothing is sent')
  const jobs = newLeadAlertJobs(to, { id: LEAD, name: 'Dana <b>Lopez</b>', leadType: 'quote', source: 'Website quote builder', quoteTotal: 3200, wantsCall: true })
  assert.equal(jobs.length, 2)
  assert.match(jobs[0].payload.subject, /New quote lead: Dana <b>Lopez<\/b> \(wants a call, \$3,200\)/)
  assert.ok(!jobs[0].payload.html.includes('<b>Lopez'), 'what the visitor typed is escaped')
  assert.notEqual(jobs[0].dedupeKey, jobs[1].dedupeKey)
})

test('the website lead form queues the reps’ alert with the lead, when alerts are on', async () => {
  globalThis.fetch = async () => new Response('{}', { status: 200 })
  let db = world({ leads: [], settings: { alerts_on: true, alert_leads: 'quote', alert_channel: 'email' } })
  const body = { name: 'Dana Lopez', email: 'dana@example.com', phone: '555-0199', lead_type: 'quote', project_type: 'RV Roof', rv_length: '32', source_page: '/contact', turnstile_token: 'ok', website: '' }
  process.env.TURNSTILE_SECRET_KEY = ''
  const res = await post(leadForm, '/api/leads/', body)
  assert.equal(res.status, 200, await res.clone().text())
  const alerts = db.tables.outbox.filter((r) => r.topic === 'lead.rep_alert')
  assert.equal(alerts.length, 2)
  assert.match(alerts[0].payload.subject, /New quote lead: Dana Lopez/)

  db = world({ leads: [] })
  await post(leadForm, '/api/leads/', body)
  assert.equal(db.tables.outbox.filter((r) => r.topic === 'lead.rep_alert').length, 0, 'off: no alert')
})

// ─── Plain helpers ───

test('hot flags, sources, ages, initials and history lines', () => {
  const settings = { hotWantsCall: true, hotQuoteOver: 2500, hotExpiringHours: 24 }
  const now = Date.parse('2026-12-08T12:00:00Z')
  const q = (extra) => ({ id: 'q', number: 'Q', total: 100, status: 'open', handoff: null, expires_at: '2026-12-11T12:00:00Z', ...extra })
  assert.deepEqual(hotFlags({ status: 'new', message: null }, q({ total: 2500 }), settings, now), ['big'])
  assert.deepEqual(hotFlags({ status: 'new', message: null }, q({ handoff: 'specialist' }), settings, now), ['call'])
  assert.deepEqual(hotFlags({ status: 'new', message: 'Wants a sales rep to call.' }, null, settings, now), ['call'])
  assert.deepEqual(hotFlags({ status: 'contacted', message: 'Wants a sales rep to call.' }, q({ handoff: 'specialist' }), settings, now), [], 'once contacted, the call was made')
  // A quote Mike built on the phone is Quoted from the start; the buyer then presses "Talk to a specialist".
  const quoted = { status: 'quoted', message: null, created_at: '2026-12-08T09:00:00Z', status_changed_at: '2026-12-08T09:00:05Z' }
  assert.deepEqual(hotFlags(quoted, q({ handoff: 'specialist', asked_at: '2026-12-08T11:00:00Z' }), settings, now), ['call'], 'a request after the last change of stage is hot, whatever the stage')
  assert.deepEqual(
    hotFlags({ ...quoted, status: 'contacted', status_changed_at: '2026-12-08T11:30:00Z' }, q({ handoff: 'specialist', asked_at: '2026-12-08T11:00:00Z' }), settings, now),
    [],
    'moving the lead on after the request answers it',
  )
  assert.deepEqual(
    hotFlags({ status: 'contacted', message: null, created_at: '2026-12-01T09:00:00Z', status_changed_at: null }, q({ handoff: 'specialist', asked_at: '2026-12-01T09:00:01Z' }), settings, now),
    [],
    'a lead moved on before stage times were kept (058) counts as answered',
  )
  assert.deepEqual(hotFlags({ ...quoted, called_at: '2026-12-08T11:20:00Z' }, q({ handoff: 'specialist', asked_at: '2026-12-08T11:00:00Z' }), settings, now), [], '“Called them” answers it without a new stage')
  assert.deepEqual(hotFlags({ ...quoted, called_at: '2026-12-08T10:00:00Z' }, q({ handoff: 'specialist', asked_at: '2026-12-08T11:00:00Z' }), settings, now), ['call'], 'a new request after the last call is hot again')
  assert.deepEqual(hotFlags({ status: 'new', message: null }, q({ expires_at: '2026-12-09T06:00:00Z' }), settings, now), ['expiring'])
  assert.deepEqual(hotFlags({ status: 'new', message: null }, q({ expires_at: '2026-12-08T06:00:00Z' }), settings, now), [], 'an expired lock isn’t "ending soon"')
  assert.deepEqual(hotFlags({ status: 'won', message: null }, q({ total: 9000 }), settings, now), [], 'closed leads are never hot')
  assert.deepEqual(hotFlags({ status: 'new', message: null }, q({ total: 9000, status: 'ordered' }), settings, now), [], 'only open quotes count')
  assert.deepEqual(hotFlags({ status: 'new', message: null }, q({ total: 9000 }), { ...settings, hotQuoteOver: 0 }, now), [], '0 turns a rule off')
  assert.equal(leadSource({ source_page: '/quote/', contractor_id: null }), 'builder')
  assert.equal(leadSource({ source_page: '/portal/admin/quotes/new/', contractor_id: null }), 'staff')
  assert.equal(leadSource({ source_page: '/contractor/acme', contractor_id: ACME }), 'dealer')
  assert.equal(leadSource({ source_page: '/contact', contractor_id: null }), 'form')
  assert.equal(ageLabel('2026-12-08T11:15:00Z', now), '45m')
  assert.equal(ageLabel('2026-12-06T12:00:00Z', now), '2d')
  assert.equal(initials('Mike Ward'), 'MW')
  assert.equal(initials('amber'), 'AM')
  assert.deepEqual(statusOptions(false).map((s) => s.key), ['new', 'contacted', 'qualified', 'closed', 'spam'])
  assert.ok(isClosedStatus('won') && isClosedStatus('spam') && !isClosedStatus('quoted'))
  assert.deepEqual(applicationStatusOptions('new').map((s) => s.key), ['new', 'contacted', 'qualified', 'closed', 'spam'], 'Applications keeps its five statuses')
  assert.deepEqual(applicationStatusOptions('won').map((s) => s.key), ['new', 'contacted', 'qualified', 'won', 'closed', 'spam'], 'plus the one a lead is in')
  assert.equal(quoteValue(q({ total: 500, status: 'ordered' })), 500)
  assert.equal(quoteValue(q({ total: 500, status: 'cancelled' })), 0)
  assert.equal(describeLeadEvent({ kind: 'reassign', actorName: 'Jordan', actorEmail: null, fromName: 'Mike Ward', toName: 'Amber Zep', detail: null }), 'Jordan moved it from Mike Ward to Amber Zep')
  assert.equal(describeLeadEvent({ kind: 'called', actorName: 'Mike Ward', actorEmail: null, fromName: null, toName: null, detail: null }), 'Mike Ward called them back')
  assert.equal(describeLeadEvent({ kind: 'status', actorName: 'Mike Ward', actorEmail: null, fromName: null, toName: null, detail: { from: 'quoted', to: 'won' } }), 'Mike Ward moved it from Quoted to Won')
})

test('open pages ask cheaply whether leads changed: only staff with Leads, and the answer moves with a claim', async () => {
  world()
  globalThis.__cs.staffUserId = undefined
  clearAdminCache()
  assert.equal((await leadChanges()).status, 401)
  signIn('mike')
  const before = (await (await leadChanges()).json()).mark
  await actions.claimLead(LEAD)
  const after = (await (await leadChanges()).json()).mark
  assert.ok(before && after && before !== after, `${before} → ${after}`)
})

test('a staff login whose active flag is empty is not offered as an owner (as sign-in treats it)', async () => {
  const db = world()
  db.tables.staff.push({ id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6', auth_user_id: 'auth-null', name: 'Null Rep', email: 'null@crazyseal.com', role: 'sales_rep', is_active: null })
  clearAdminCache()
  assert.deepEqual((await salesReps()).map((r) => r.name), ['Amber Zep', 'Mike Ward'])
})

test('“Called them”: the owner (or anyone, while it’s unclaimed) marks the call made; it’s in the history and the flag goes', async () => {
  const db = world({ leads: [lead({ owner_staff_id: MIKE, message: 'Quote builder: 32 ft RV.\n\nWants a sales rep to call.' })] })
  signIn('amber')
  assert.match((await actions.markLeadCalled(LEAD)).error, /Mike Ward’s lead/)
  signIn('mike')
  const before = await getLead(LEAD)
  assert.deepEqual(before.hot, ['call'])
  assert.equal((await actions.markLeadCalled(LEAD)).ok, true)
  assert.equal(db.tables.lead_events.at(-1).kind, 'called')
  clearAdminCache()
  const after = await getLeads({ type: 'all', status: 'open', source: 'all', owner: 'all', hot: false, page: 1, board: null, me: MIKE })
  assert.deepEqual(after.rows[0].hot, [])
})

test('search finds a lead by the company or number on its quote (the staff builder saves the company there)', async () => {
  world({ quotes: [{ id: 'q1', lead_id: LEAD, number: 'Q-1042', total: 900, status: 'open', handoff: null, expires_at: new Date(Date.now() + 86_400_000).toISOString(), created_at: new Date().toISOString(), company: 'Acme Roofing' }] })
  const base = { type: 'all', status: 'all', source: 'all', owner: 'all', hot: false, page: 1, board: null, me: null }
  assert.deepEqual((await getLeads({ ...base, q: 'acme' })).rows.map((r) => [r.name, r.company]), [['Dana Lopez', 'Acme Roofing']])
  assert.equal((await getLeads({ ...base, q: 'q-1042' })).total, 1)
})

test('before 058 the board keeps its Closed column (the only way to close a lead then), even with none on the dates', async () => {
  const db = world({ leads: [lead(), lead({ id: LEAD2, name: 'Old one', status: 'closed', created_at: '2025-01-05T15:00:00Z' })] })
  // The database doesn't have 058's columns yet: a read that names them is refused, as PostgREST does.
  db.hooks.before.push(({ table, op, query }) => {
    if (table === 'leads' && op === 'select' && /owner_staff_id/.test(query.columns ?? '')) query.failWith = { code: '42703', message: 'column leads.owner_staff_id does not exist' }
  })
  const { parsePeriod } = await import('@/lib/portal/admin/ranges')
  const r = await getLeads({ type: 'all', status: 'open', page: 1, board: 'status', period: parsePeriod({ range: 'today' }, { today: new Date().toISOString().slice(0, 10) }) })
  assert.equal(r.ready, false)
  assert.deepEqual(r.columns.map((c) => c.key), ['new', 'contacted', 'qualified', 'closed', 'spam'])
  assert.equal(r.columns.find((c) => c.key === 'closed').count, 0)
  assert.equal(r.elsewhere, 1, 'the old closed lead is counted under other dates')
})
