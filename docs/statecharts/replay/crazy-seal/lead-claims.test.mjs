// Replays the LeadClaims model's shortest paths (docs/statecharts/lead-claims) against Crazy Seal's
// real lead code: the server actions behind Claim, Release, the Owner menu, the board's moves and
// their Undo (src/lib/portal/admin/lead-actions.ts), Curtis Live's find_leads and update_lead
// (src/lib/agent/staff/tools.ts, src/lib/agent/live/admin-tools.ts), and the staff quote's claim
// (src/lib/leads/staff-quote-lead.ts). A fake database runs migration 058's functions as their
// JavaScript copies (lead-claims.fakes.mjs); each runs whole, as the row lock makes the real ones.
// Several people act at once (asStaff, staff-admin.fakes.mjs), each signed in as themselves with
// the sections their role has by default (DEFAULT_PERMISSIONS).
//
// The tests named "holds" assert a rule. The ones named "breaks" assert what the code does today
// on the model's trace, so each fails once that path is fixed: turn it round then.
// Run with: node --import ./staff-admin.register.mjs --test lead-claims.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'

process.env.SUPABASE_SECRET_KEY = 'replay-only-secret'

const { asStaff } = await import('./staff-admin.fakes.mjs')
const { createLeadDb } = await import('./lead-claims.fakes.mjs')
const { DEFAULT_PERMISSIONS } = await import('@/lib/portal/admin/sections')
const { claimLead, releaseLead, assignLead, setLeadStatus, markLeadCalled, setLeadReferral } = await import('@/lib/portal/admin/lead-actions')
const { leadEvents } = await import('@/lib/portal/admin/leads')
const { ADMIN_TOOLS } = await import('@/lib/agent/live/admin-tools')
const { STAFF_TOOLS } = await import('@/lib/agent/staff/tools')
const { claimStaffQuoteLead } = await import('@/lib/leads/staff-quote-lead')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')

const LEAD = '11111111-1111-4111-8111-111111111111'
const ANN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const BOB = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
const ADA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3'
const ACME = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1'

const person = (email, name, role) => ({ email, name, role, via: 'staff', sections: [...DEFAULT_PERMISSIONS[role]] })
const Ann = person('ann@crazyseal.com', 'Ann Lee', 'sales_rep')
const Bob = person('bob@crazyseal.com', 'Bob Reyes', 'sales_rep')
const Ada = person('ada@crazyseal.com', 'Ada Park', 'admin')

function world({ status = 'new', owner = null } = {}) {
  clearAdminCache()
  const db = createLeadDb({
    staff: [
      { id: ANN, email: Ann.email, name: Ann.name, role: 'sales_rep', is_active: true },
      { id: BOB, email: Bob.email, name: Bob.name, role: 'sales_rep', is_active: true },
      { id: ADA, email: Ada.email, name: Ada.name, role: 'admin', is_active: true },
    ],
    leads: [
      {
        id: LEAD, created_at: '2026-12-14T14:00:00Z', name: 'Dana Lopez', email: 'dana@example.com', phone: '555-0199', lead_type: 'quote', status,
        source_page: '/quote/', message: 'Quote builder: 32 ft RV.', contractor_id: null, zoho_lead_id: null, location: '85004', project_type: 'RV',
        owner_staff_id: owner, claimed_at: owner ? '2026-12-14T14:10:00Z' : null, owner_notice_at: null, referred_contractor_id: null, referred_at: null,
        status_changed_at: null, called_at: null,
      },
    ],
    contractors: [{ id: ACME, company: 'Acme Roofing', first_name: null, last_name: null, email: 'office@acme.test' }],
    lead_settings: [{ id: true, hot_wants_call: true, hot_quote_over: 2500, hot_expiring_hours: 24, alerts_on: false, alert_channel: 'email', alert_leads: 'quote', assign_email: false }],
    quotes: [],
    quote_events: [],
  })
  globalThis.__sa = { db, admin: null, mail: [], after: [] }
  return db
}
const lead = (db) => db.rows('leads').find((l) => l.id === LEAD)
/** The lead's history as lines: "claim - -> Ann Lee (Ann Lee)", "status new -> quoted (Ann Lee)", "referral - -> Acme Roofing (Bob Reyes)". */
const history = (db) =>
  db.rows('lead_events').map((e) =>
    e.kind === 'status'
      ? `status ${e.detail.from} -> ${e.detail.to} (${e.actor_name})`
      : e.kind === 'referral'
        ? `referral ${e.detail.from_name ?? '-'} -> ${e.detail.to_name ?? '-'} (${e.actor_name})`
        : `${e.kind} ${e.from_name ?? '-'} -> ${e.to_name ?? '-'} (${e.actor_name})`,
  )

/** Holds the first query that matches until released: `reached` resolves when it arrives. */
function pauseAt(db, match) {
  let arrived, release
  const reached = new Promise((r) => (arrived = r))
  const gate = new Promise((r) => (release = r))
  let armed = true
  db.hooks.before.push(async (q) => {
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
const ownerCall = (action) => (q) => q.table === 'rpc:lead_set_owner' && q.query.args.p_action === action

// Curtis Live, as the registry runs a direct write: parse, scope, propose, then execute with the proposal's input.
const curtisActor = (who) => ({ kind: 'staff', email: who.email, name: who.name, role: who.role, sections: who.sections, viewAs: null })
async function curtis(who, name, raw) {
  const tool = [...ADMIN_TOOLS, ...STAFF_TOOLS].find((t) => t.name === name)
  const actor = curtisActor(who)
  const input = tool.parse(raw)
  assert.equal(typeof input, 'object', String(input))
  if (tool.run) return JSON.parse(await asStaff(who, () => tool.run(actor, input, { agent: 'curtis-live', conversationId: null })))
  assert.equal(await tool.scope?.(actor, input) ?? true, true)
  const proposal = await asStaff(who, () => tool.propose(actor, input, { agent: 'curtis-live', conversationId: null }))
  assert.equal(typeof proposal, 'object', String(proposal))
  return asStaff(who, () => tool.execute(actor, proposal.input, { agent: 'curtis-live', conversationId: null }))
}

// ─── Owners ───

test('holds ClaimOnlyWhileUnclaimed: two reps press Claim at once; one gets it, the other is told who did', async () => {
  const db = world()
  // Both requests reach lead_set_owner before either runs; the row lock then takes them one at a time.
  meetAt(db, 2, ownerCall('claim'))
  const [a, b] = await Promise.all([asStaff(Ann, () => claimLead(LEAD)), asStaff(Bob, () => claimLead(LEAD))])
  const won = a.ok ? 'Ann Lee' : 'Bob Reyes'
  assert.equal([a, b].filter((r) => r.ok).length, 1, 'exactly one claim lands')
  const lost = a.ok ? b : a
  assert.match(lost.error, new RegExp(`^This lead went to ${won} `))
  assert.equal(lead(db).owner_staff_id, a.ok ? ANN : BOB)
  assert.deepEqual(history(db), [`claim - -> ${won} (${won})`])
})

test('holds ClaimOnlyWhileUnclaimed: a Claim from a page that still says Unclaimed can’t undo an admin’s assignment that landed first', async () => {
  const db = world()
  // Ada (her page shows Unclaimed) gives it to Bob; Ann's page still shows Unclaimed and she presses Claim.
  assert.equal((await asStaff(Ada, () => assignLead(LEAD, BOB, null))).ok, true)
  const r = await asStaff(Ann, () => claimLead(LEAD))
  assert.equal(r.ok, false)
  assert.match(r.error, /^This lead went to Bob Reyes /)
  assert.equal(lead(db).owner_staff_id, BOB)
  assert.deepEqual(history(db), ['assign - -> Bob Reyes (Ada Park)'])
})

test('holds AssignOnlyOverTheOwnerSeen: on the page, an admin’s pick from a stale Owner menu is refused when a rep claimed first', async () => {
  const db = world()
  // Ada's menu says Unclaimed (expect null); Ann claims; Ada picks Bob.
  assert.equal((await asStaff(Ann, () => claimLead(LEAD))).ok, true)
  const r = await asStaff(Ada, () => assignLead(LEAD, BOB, null))
  assert.equal(r.ok, false)
  assert.match(r.error, /^This lead went to Ann Lee .*Look again, then pick again/)
  assert.equal(lead(db).owner_staff_id, ANN)
  assert.deepEqual(history(db), ['claim - -> Ann Lee (Ann Lee)'])
})

test('holds AssignOnlyOverTheOwnerSeen: Curtis Live never gives away a lead a rep claimed after find_leads showed it unclaimed', async () => {
  // today-curtis.cfg's shortest trace: Ann claims; Ada asks Curtis (from what find_leads showed her).
  // Since 2026-12-14 update_lead takes owner_seen (what find_leads showed) and pins its card to the
  // owner it read, so both ways round Ann keeps her lead and Ada is told who has it.
  const db = world()
  const found = await curtis(Ada, 'find_leads', { query: 'Dana' })
  assert.equal(found[0].owner, null, 'find_leads shows Ada the lead unclaimed')
  assert.equal((await asStaff(Ann, () => claimLead(LEAD))).ok, true, 'Ann claims it and starts calling Dana')
  const tool = [...ADMIN_TOOLS, ...STAFF_TOOLS].find((t) => t.name === 'update_lead')
  const said = await asStaff(Ada, () => tool.propose(curtisActor(Ada), tool.parse({ lead_id: LEAD, action: 'assign', rep: 'Bob', owner_seen: 'unclaimed' }), { agent: 'curtis-live', conversationId: null }))
  assert.match(String(said), /^It changed since you looked: Ann Lee has it now, not unclaimed\./)
  assert.equal(lead(db).owner_staff_id, ANN)
  // The other order: Curtis's card is made while it's unclaimed, then Ann claims, then it runs.
  const db2 = world()
  const card = await asStaff(Ada, () => tool.propose(curtisActor(Ada), tool.parse({ lead_id: LEAD, action: 'assign', rep: 'Bob', owner_seen: 'unclaimed' }), { agent: 'curtis-live', conversationId: null }))
  assert.equal(card.input.expect_owner, 'none')
  assert.equal((await asStaff(Ann, () => claimLead(LEAD))).ok, true)
  const r = await asStaff(Ada, () => tool.execute(curtisActor(Ada), tool.parse(card.input), { agent: 'curtis-live', conversationId: null }))
  assert.equal(r.ok, false)
  assert.match(r.error, /Ann Lee/)
  assert.equal(lead(db2).owner_staff_id, ANN)
  assert.deepEqual(history(db2), ['claim - -> Ann Lee (Ann Lee)'])
})

test('holds RepsWorkOnlyTheirOwnOrUnclaimed: a rep can’t release, move, refer, mark called or assign another rep’s lead', async () => {
  const db = world({ owner: ANN })
  const tries = await asStaff(Bob, async () => ({
    release: await releaseLead(LEAD),
    status: await setLeadStatus(LEAD, 'lost'),
    called: await markLeadCalled(LEAD),
    referral: await setLeadReferral(LEAD, ACME),
    assign: await assignLead(LEAD, BOB, ANN),
    claim: await claimLead(LEAD),
  }))
  assert.equal(tries.release.error, 'It’s Ann Lee’s lead now, so you can’t release it.')
  assert.equal(tries.status.error, 'This is Ann Lee’s lead. Ask them or an admin to change it.')
  assert.equal(tries.called.error, 'This is Ann Lee’s lead. Ask them or an admin to change it.')
  assert.equal(tries.referral.error, 'This is Ann Lee’s lead. Ask them or an admin to change it.')
  assert.equal(tries.assign.error, 'Only admins assign leads. Sales reps claim their own.')
  assert.match(tries.claim.error, /^This lead went to Ann Lee /)
  // Through Curtis Live too: the same server actions, the same answers.
  assert.equal((await curtis(Bob, 'update_lead', { lead_id: LEAD, action: 'status', status: 'lost' })).error, 'This is Ann Lee’s lead. Ask them or an admin to change it.')
  assert.match(String(await asStaff(Bob, () => [...ADMIN_TOOLS, ...STAFF_TOOLS].find((t) => t.name === 'update_lead').propose(curtisActor(Bob), { lead_id: LEAD, action: 'assign', rep: 'Bob' }, { agent: 'curtis-live', conversationId: null }))), /^Only an admin can give a lead to a rep or take it from one\. Ann Lee has it\./)
  assert.equal(lead(db).owner_staff_id, ANN)
  assert.equal(lead(db).status, 'new')
  assert.deepEqual(history(db), [])
})

test('breaks RepsWorkOnlyTheirOwnOrUnclaimed: a staff quote’s move to Quoted lands on the lead another rep claimed a moment before', async () => {
  // today-quote.cfg's shortest trace: Ann's staff quote saved its new lead; before claimStaffQuoteLead
  // claims it, Bob claims it from his Leads page; Ann's claim is refused (only logged) and her move
  // to Quoted (p_rep null) lands on Bob's lead.
  const db = world()
  const gate = pauseAt(db, (q) => ownerCall('claim')(q) && q.query.args.p_actor.email === Ann.email)
  const quote = asStaff(Ann, () => claimStaffQuoteLead(LEAD, { email: Ann.email, name: Ann.name, role: 'sales_rep', via: 'staff' }))
  await gate.reached
  assert.equal((await asStaff(Bob, () => claimLead(LEAD))).ok, true)
  gate.release()
  await quote
  assert.equal(lead(db).owner_staff_id, BOB)
  assert.equal(lead(db).status, 'quoted')
  assert.deepEqual(history(db), ['claim - -> Bob Reyes (Bob Reyes)', 'status new -> quoted (Ann Lee)'])
})

test('holds HistoryMatches: every claim, move, assignment and release has its line, in order, from and to', async () => {
  const db = world()
  assert.equal((await asStaff(Ann, () => claimLead(LEAD))).ok, true)
  assert.equal((await asStaff(Ann, () => setLeadStatus(LEAD, 'contacted'))).ok, true)
  assert.equal((await asStaff(Ada, () => assignLead(LEAD, BOB, ANN))).ok, true)
  assert.equal((await asStaff(Ann, () => setLeadStatus(LEAD, 'qualified'))).ok, false, 'Ann’s page is behind: it’s Bob’s now')
  assert.equal((await asStaff(Bob, () => setLeadReferral(LEAD, ACME))).ok, true)
  assert.equal((await asStaff(Bob, () => releaseLead(LEAD))).ok, true)
  assert.equal((await asStaff(Ada, () => assignLead(LEAD, null, null))).message, 'No change')
  assert.deepEqual(history(db), [
    'claim - -> Ann Lee (Ann Lee)',
    'status new -> contacted (Ann Lee)',
    'reassign Ann Lee -> Bob Reyes (Ada Park)',
    'referral - -> Acme Roofing (Bob Reyes)',
    'release Bob Reyes -> - (Bob Reyes)',
  ])
  // The lead's page reads them newest first.
  assert.deepEqual((await leadEvents(LEAD)).map((e) => e.kind), ['release', 'referral', 'reassign', 'status', 'claim'])
  assert.equal(lead(db).owner_staff_id, null)
})

// ─── Stages ───

test('breaks NoStaleStageOverwrite: a move from a page that is behind lands over a newer move (last write wins)', async () => {
  // today-stages.cfg's shortest trace: Ann and Bob both see New. Ann moves it to Quoted; Bob's board,
  // still showing New, moves it to Lost.
  const db = world()
  assert.equal((await asStaff(Ann, () => setLeadStatus(LEAD, 'quoted'))).ok, true)
  const r = await asStaff(Bob, () => setLeadStatus(LEAD, 'lost'))
  assert.deepEqual(r, { ok: true, message: 'Moved to Lost' })
  assert.equal(lead(db).status, 'lost')
  // The history says what happened, in order: nothing is lost there.
  assert.deepEqual(history(db), ['status new -> quoted (Ann Lee)', 'status quoted -> lost (Bob Reyes)'])
})

test('breaks UndoOnlyYourOwnMove: Undo puts back the old stage over someone else’s later move', async () => {
  // Ann moves the card from New to Lost (the board offers Undo: setLeadStatus(id, 'new')). Bob, on a
  // page still showing New, moves it to Quoted. Ann presses Undo.
  const db = world()
  assert.equal((await asStaff(Ann, () => setLeadStatus(LEAD, 'lost'))).ok, true)
  assert.equal((await asStaff(Bob, () => setLeadStatus(LEAD, 'quoted'))).ok, true)
  const undo = await asStaff(Ann, () => setLeadStatus(LEAD, 'new'))
  assert.equal(undo.ok, true)
  assert.equal(lead(db).status, 'new', 'Bob’s Quoted is gone')
  assert.deepEqual(history(db), ['status new -> lost (Ann Lee)', 'status lost -> quoted (Bob Reyes)', 'status quoted -> new (Ann Lee)'])
})

test('breaks UndoOnlyYourOwnMove: a move to the stage it is already in says "Moved", and its Undo reverts the other person’s move', async () => {
  // today-quote.cfg's UndoOnlyYourOwnMove trace: Ann moves it from New to Lost; Bob, whose page still
  // shows New, moves it to Lost too: nothing changes, but he is told "Moved to Lost" and gets Undo.
  const db = world()
  assert.equal((await asStaff(Ann, () => setLeadStatus(LEAD, 'lost'))).ok, true)
  assert.deepEqual(await asStaff(Bob, () => setLeadStatus(LEAD, 'lost')), { ok: true, message: 'Moved to Lost' })
  assert.equal(db.rows('lead_events').length, 1, 'no line for Bob: nothing moved')
  assert.equal((await asStaff(Bob, () => setLeadStatus(LEAD, 'new'))).ok, true, 'Bob’s Undo')
  assert.equal(lead(db).status, 'new', 'Ann’s Lost is undone by Bob')
  assert.deepEqual(history(db), ['status new -> lost (Ann Lee)', 'status lost -> new (Bob Reyes)'])
})
