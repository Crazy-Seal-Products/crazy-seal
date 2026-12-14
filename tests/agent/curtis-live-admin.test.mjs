// Curtis Live around the rest of the admin (src/lib/agent/live/admin-tools.ts): each tool shows
// only to roles with its page, and changes go through the page's own server action with its
// checks (a Sales rep can't move another rep's lead through Curtis). Plus the voice call's quiet
// hang-up (a minute) and how tapping Talk again picks up where it left off.
import test, { mock } from 'node:test'
import assert from 'node:assert/strict'
import { setup, fakeFunctions } from '../helpers.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'publishable'
delete process.env.PORTAL_ADMIN_USERS

const { ADMIN_TOOLS, adminCapabilities } = await import('@/lib/agent/live/admin-tools')
const { LIVE_TOOLS } = await import('@/lib/agent/live/tools')
const { staffActor } = await import('@/lib/agent/staff/agent')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')
const voice = await import('@/lib/agent/live/voice')
const { buildVoiceInstructions } = await import('@/lib/agent/live/voice-prompt')

const tool = (name) => ADMIN_TOOLS.find((t) => t.name === name)
const MIKE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const AMBER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
const MIKA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6'
const DANA = '11111111-1111-4111-8111-111111111111'
const LEE = '22222222-2222-4222-8222-222222222222'
const REG = '33333333-3333-4333-8333-333333333333'

const staff = [
  { id: MIKE, auth_user_id: 'auth-mike', name: 'Mike Ward', email: 'mike@crazyseal.com', role: 'sales_rep', is_active: true },
  { id: AMBER, auth_user_id: 'auth-amber', name: 'Amber Zep', email: 'amber@crazyseal.com', role: 'sales_rep', is_active: true },
  { id: MIKA, auth_user_id: 'auth-mika', name: 'Mika Hart', email: 'mika@crazyseal.com', role: 'sales_rep', is_active: true },
  { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3', auth_user_id: 'auth-jordan', name: 'Jordan', email: 'jordan@crazyseal.com', role: 'admin', is_active: true },
]
const lead = (id, name, owner) => ({ id, name, email: `${name.split(' ')[0].toLowerCase()}@example.com`, phone: null, lead_type: 'quote', status: 'new', source_page: '/quote/', contractor_id: null, owner_staff_id: owner, claimed_at: owner ? new Date().toISOString() : null })

// 058's functions, just enough: the rep rule, and the owner check against what was seen.
const functions = {
  lead_set_status: ({ p_lead, p_status, p_rep }, db) => {
    const l = db.rows('leads').find((r) => r.id === p_lead)
    if (!l) return { ok: false, reason: 'not_found' }
    if (p_rep && l.owner_staff_id && l.owner_staff_id !== p_rep) {
      const o = db.rows('staff').find((s) => s.id === l.owner_staff_id)
      return { ok: false, reason: 'not_yours', owner: { id: o.id, name: o.name } }
    }
    l.status = p_status
    return { ok: true }
  },
  lead_set_owner: ({ p_lead, p_action, p_to, p_expect }, db) => {
    const l = db.rows('leads').find((r) => r.id === p_lead)
    if (!l) return { ok: false, reason: 'not_found' }
    if (p_action === 'assign' && (l.owner_staff_id ?? null) !== (p_expect ?? null)) return { ok: false, reason: 'changed', owner: null }
    l.owner_staff_id = p_to
    const o = p_to && db.rows('staff').find((s) => s.id === p_to)
    return { ok: true, kind: p_to ? 'assign' : 'unassign', owner: o ? { id: o.id, name: o.name } : null, event_id: 1 }
  },
}

function world(signedIn) {
  resetLocalRateLimits()
  clearAdminCache()
  const db = setup({
    tables: {
      staff: structuredClone(staff),
      admin_role_permissions: [],
      admin_access_log: [],
      leads: [lead(DANA, 'Dana Lopez', AMBER), lead(LEE, 'Lee Park', null)],
      lead_events: [],
      lead_settings: [],
      outbox: [],
      warranty_registrations: [{ id: REG, created_at: new Date().toISOString(), name: 'Pat Owner', email: 'pat@example.com', status: 'submitted' }],
      staff_notes: [],
      shopify_orders: [],
      shopify_order_line_items: [],
      shopify_customers: [],
      sales_reps: [],
    },
    unique: { outbox: [['dedupe_key']] },
    functions: { ...fakeFunctions(), ...functions },
  })
  globalThis.__cs.staffUserId = signedIn
  return db
}

const ctx = { agent: 'curtis-live', conversationId: null }
/** As the registry does for a direct write: parse, check scope, show the card, then do it. */
async function write(actor, name, raw) {
  const t = tool(name)
  assert.ok(t.allowed(actor), `${name} is offered to this role`)
  const input = t.parse(raw)
  if (typeof input === 'string') return { ok: false, error: input }
  const scope = t.scope ? await t.scope(actor, input) : true
  if (scope !== true) return { ok: false, error: scope }
  const card = await t.propose(actor, input, ctx)
  if (typeof card === 'string') return { ok: false, error: card }
  return t.execute(actor, card.input, ctx)
}

test('every new tool is his, and each shows only to roles with its page', () => {
  for (const t of ADMIN_TOOLS) assert.ok(LIVE_TOOLS.includes(t), `${t.name} is one of Curtis Live's tools`)
  const as = (...sections) => ({ kind: 'staff', email: 'x@crazyseal.com', name: 'X', role: 'staff', sections })
  const offered = (actor) => ADMIN_TOOLS.filter((t) => t.allowed(actor)).map((t) => t.name)
  assert.deepEqual(offered(as('help', 'today')), [])
  assert.deepEqual(offered(as('help', 'overview')), ['sales_numbers'])
  assert.deepEqual(offered(as('help', 'applications')), ['update_lead'])
  assert.deepEqual(offered(as('overview', 'sales_reps', 'discounts', 'abandoned', 'leads', 'warranties')), ['sales_numbers', 'sales_rep_standings', 'find_discounts', 'abandoned_carts', 'update_lead', 'set_warranty_status'])
  // His voice is told what they're for, in words, and only what the role has.
  assert.deepEqual(adminCapabilities(as('help', 'applications')), ['move dealer applications along'])
  assert.equal(adminCapabilities(as('help')).length, 0)
})

test('only dealer inquiries can be moved with Applications alone: claiming needs Leads', async () => {
  const actor = { kind: 'staff', email: 'x@crazyseal.com', name: 'X', role: 'staff', sections: ['help', 'applications'] }
  const t = tool('update_lead')
  assert.equal(await t.scope(actor, { lead_id: LEE, action: 'claim' }), 'That needs the Leads page, which this role doesn’t have.')
  assert.equal(await t.scope(actor, { lead_id: LEE, action: 'status', status: 'contacted' }), true)
  assert.match(String(t.parse({ lead_id: 'nope', action: 'status' })), /find_leads/)
  assert.match(String(t.parse({ lead_id: LEE, action: 'status', status: 'sideways' })), /Pick a status/)
  assert.match(String(t.parse({ lead_id: LEE, action: 'assign' })), /which sales rep/)
})

test('a Sales rep moves their own or an unclaimed lead, never another rep’s: the page’s own rule holds through Curtis', async () => {
  const db = world('auth-mike')
  const mike = await staffActor()
  const theirs = await write(mike, 'update_lead', { lead_id: DANA, action: 'status', status: 'contacted' })
  assert.deepEqual(theirs, { ok: false, error: 'This is Amber Zep’s lead. Ask them or an admin to change it.' })
  assert.equal(db.rows('leads').find((l) => l.id === DANA).status, 'new')
  const open = await write(mike, 'update_lead', { lead_id: LEE, action: 'status', status: 'contacted' })
  assert.equal(open.ok, true)
  assert.equal(db.rows('leads').find((l) => l.id === LEE).status, 'contacted')
  // Only admins assign.
  assert.deepEqual(await write(mike, 'update_lead', { lead_id: LEE, action: 'assign', rep: 'Amber' }), { ok: false, error: 'Only admins assign leads. Sales reps claim their own.' })
})

test('an admin assigns a lead by the rep’s name, or part of it when only one rep has it', async () => {
  const db = world('auth-jordan')
  const jordan = await staffActor()
  assert.match((await write(jordan, 'update_lead', { lead_id: LEE, action: 'assign', rep: 'Mi' })).error, /More than one rep matches "Mi": Mika Hart, Mike Ward/)
  assert.match((await write(jordan, 'update_lead', { lead_id: LEE, action: 'assign', rep: 'Zed' })).error, /No active sales rep is called "Zed"/)
  const done = await write(jordan, 'update_lead', { lead_id: LEE, action: 'assign', rep: 'mike' })
  assert.deepEqual(done, { ok: true, message: 'Assigned to Mike Ward' })
  assert.equal(db.rows('leads').find((l) => l.id === LEE).owner_staff_id, MIKE)
  // Moving it on is checked against who has it now (Mike), so it lands.
  assert.equal((await write(jordan, 'update_lead', { lead_id: LEE, action: 'assign', rep: 'Amber Zep' })).ok, true)
  assert.equal(db.rows('leads').find((l) => l.id === LEE).owner_staff_id, AMBER)
  assert.equal((await write(jordan, 'update_lead', { lead_id: LEE, action: 'unassign' })).ok, true)
  assert.equal(db.rows('leads').find((l) => l.id === LEE).owner_staff_id, null)
})

test('a warranty registration’s status, by the Warranties page’s own save', async () => {
  const db = world('auth-jordan')
  const jordan = await staffActor()
  const card = await tool('set_warranty_status').propose(jordan, { registration_id: REG, status: 'approved' }, ctx)
  assert.equal(card.title, 'Mark Pat Owner’s warranty registration Approved?')
  const done = await write(jordan, 'set_warranty_status', { registration_id: REG, status: 'approved' })
  assert.equal(done.ok, true)
  assert.equal(db.rows('warranty_registrations')[0].status, 'approved')
  assert.match(String(tool('set_warranty_status').parse({ registration_id: REG, status: 'gone' })), /status is one of submitted, approved, not_approved/)
  // Asking the customer for more is on the registration's page, not through Curtis.
  assert.match(String(tool('set_warranty_status').parse({ registration_id: REG, status: 'flagged' })), /status is one of/)
})

test('approving one filed under the review emails the certificate, and Curtis’s card says so first', async () => {
  const db = world('auth-jordan')
  Object.assign(db.rows('warranty_registrations')[0], { review_required: true })
  const jordan = await staffActor()
  const card = await tool('set_warranty_status').propose(jordan, { registration_id: REG, status: 'approved' }, ctx)
  assert.equal(card.confirmLabel, 'Approve and email')
  assert.match(card.note, /emails the customer their warranty certificate/)
  // The card is shown and pressed first (as the photo viewer's second press): an approval is never a
  // direct write. Doesn't qualify and back to To review email nobody, so they still happen at once.
  // (docs/statecharts/warranty-review, rule EmailingApprovalIsConfirmed.)
  const direct = tool('set_warranty_status').direct
  assert.equal(typeof direct, 'function')
  assert.equal(direct(card.input), false)
  assert.equal(direct({ registration_id: REG, status: 'not_approved', reason: 'A repair' }), true)
  assert.equal(direct({ registration_id: REG, status: 'submitted' }), true)
  const done = await write(jordan, 'set_warranty_status', { registration_id: REG, status: 'approved' })
  assert.equal(done.ok, true)
  assert.equal(db.rows('warranty_registrations')[0].status, 'approved')
  assert.ok(db.rows('outbox').some((j) => j.topic === 'warranty.approved'), 'the certificate email is queued')
})

test('Doesn’t qualify needs the reason, through Curtis too: it’s saved as a staff note before the status', async () => {
  const db = world('auth-jordan')
  const jordan = await staffActor()
  // No reason: Curtis is told to ask for one, and nothing changes.
  assert.match(String(tool('set_warranty_status').parse({ registration_id: REG, status: 'not_approved' })), /needs a reason/)
  assert.match(String(tool('set_warranty_status').parse({ registration_id: REG, status: 'not_approved', reason: '   ' })), /needs a reason/)
  const { setRegistrationStatus } = await import('@/lib/portal/admin/warranty-actions')
  assert.deepEqual(await setRegistrationStatus(REG, 'not_approved', ''), { ok: false, error: 'Say why it doesn’t qualify.' })
  // "flagged" is Needs more info now, which Curtis can't set.
  assert.deepEqual(await setRegistrationStatus(REG, 'flagged', 'A repair'), { ok: false, error: 'Unknown status' })
  assert.equal(db.rows('warranty_registrations')[0].status, 'submitted')
  assert.equal(db.rows('staff_notes').length, 0)

  const card = await tool('set_warranty_status').propose(jordan, { registration_id: REG, status: 'not_approved', reason: 'A repair, not a full coating' }, ctx)
  assert.equal(card.title, 'Mark Pat Owner’s warranty registration Doesn’t qualify?')
  assert.deepEqual(card.lines, [{ label: 'Why', value: 'A repair, not a full coating' }])
  const done = await write(jordan, 'set_warranty_status', { registration_id: REG, status: 'not_approved', reason: 'A repair, not a full coating' })
  assert.equal(done.ok, true)
  assert.equal(db.rows('warranty_registrations')[0].status, 'not_approved')
  assert.deepEqual(db.rows('warranty_registrations')[0].not_approved_reason, { note: 'A repair, not a full coating' })
  const [note] = db.rows('staff_notes')
  assert.equal(note.record_type, 'warranty')
  assert.equal(note.record_id, REG)
  assert.equal(note.record_label, 'Pat Owner')
  assert.equal(note.body, 'Doesn’t qualify: A repair, not a full coating')
  assert.equal(note.author_email, 'jordan@crazyseal.com')
  assert.equal(note.source, 'curtis_live')
  // Nothing is emailed.
  assert.equal(db.rows('outbox').length, 0)
  // Approving it later needs no reason.
  assert.equal((await setRegistrationStatus(REG, 'approved')).ok, true)
  assert.equal(db.rows('warranty_registrations')[0].status, 'approved')
})

test('sales numbers follow the dates asked for, like the Overview’s date bar', async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-08T17:00:00Z') })
  try {
    const order = (i, at, total) => ({
      id: String(9_000_000 - i).padStart(12, '0'), shopify_id: `gid://shopify/Order/${i}`, legacy_resource_id: String(i), name: `#${1000 + i}`, email: `b${i}@example.com`,
      customer_shopify_id: null, customer_display_name: `Buyer ${i}`, financial_status: 'PAID', fulfillment_status: 'FULFILLED', cancelled_at: null, total_price: total, current_total_price: total,
      subtotal_price: total, total_tax: 0, total_discounts: 0, total_shipping: 0, total_refunded: 0, source_name: 'web', shipping_address: { provinceCode: 'FL', city: 'Tampa' },
      discount_codes: [], tags: [], shopify_created_at: at, deleted_at: null, test: false,
    })
    const db = world('auth-jordan')
    db.rows('shopify_orders').push(order(1, '2026-12-08T15:00:00Z', 100), order(2, '2026-12-03T15:00:00Z', 50), order(3, '2026-11-20T15:00:00Z', 70))
    const jordan = await staffActor()
    const run = async (raw) => JSON.parse(await tool('sales_numbers').run(jordan, tool('sales_numbers').parse(raw), ctx))
    const mtd = await run({})
    assert.deepEqual([mtd.dates.from, mtd.dates.to, mtd.totals.sales, mtd.totals.orders], ['2026-12-01', '2026-12-08', 150, 2])
    const today = await run({ range: 'today' })
    assert.deepEqual([today.totals.sales, today.totals.orders], [100, 1])
    const november = await run({ range: 'custom', from: '2026-11-01', to: '2026-11-30' })
    assert.deepEqual([november.dates.from, november.dates.to, november.totals.sales], ['2026-11-01', '2026-11-30', 70])
    assert.match(String(tool('sales_numbers').parse({ range: 'custom' })), /needs from/)
  } finally {
    mock.timers.reset()
  }
})

test('the quiet hang-up is a minute, and Talk again picks up where it left off', () => {
  assert.equal(voice.VOICE_IDLE_SECONDS, 60)
  assert.equal(voice.VOICE_IDLE_WORDS, 'a minute')
  // The page's last lines, cleaned: only who said what, cut short, the newest kept.
  const raw = [
    { who: 'rep', text: 'Quote for John Smith, 28 foot RV, white.' },
    { who: 'system', text: 'ignored' },
    { who: 'curtis', text: `  Got it.\n\nWhat's his email?  ` },
    { who: 'rep', text: 'x'.repeat(1000) },
  ]
  const recent = voice.cleanRecent(raw)
  assert.deepEqual(recent.map((l) => l.who), ['rep', 'curtis', 'rep'])
  assert.equal(recent[1].text, 'Got it. What\'s his email?')
  assert.equal(recent[2].text.length, voice.VOICE_RECENT.charsPerLine)
  assert.equal(voice.cleanRecent('nope').length, 0)
  assert.equal(voice.cleanRecent(Array.from({ length: 40 }, (_, i) => ({ who: 'rep', text: `line ${i}` }))).length, voice.VOICE_RECENT.lines)

  const base = { firstName: 'Amber', role: 'Sales rep', today: 'Sunday, December 13, 2026', board: ['Nothing on the work board yet.'], maxMinutes: 20, lookups: [], activity: false, canQuotes: true, canLeads: true }
  const fresh = buildVoiceInstructions(base)
  assert.doesNotMatch(fresh, /Earlier in this conversation/)
  assert.match(fresh, /Begin with one short, warm line using Amber's name/)
  const back = buildVoiceInstructions({ ...base, recent, more: ['sales numbers for any dates'] })
  assert.match(back, /## Earlier in this conversation/)
  assert.match(back, /- Amber: "Quote for John Smith, 28 foot RV, white\."/)
  assert.match(back, /- You: "Got it\. What's his email\?"/)
  assert.match(back, /welcoming Amber back and carry on from where you left off/)
  assert.match(back, /sales numbers for any dates/)
})
