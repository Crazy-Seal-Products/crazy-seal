// Curtis Live around the rest of the admin (src/lib/agent/live/admin-tools.ts and, for the rest of
// the Warranties page's buttons, warranty-tools.ts): each tool shows only to roles with its page, and
// changes go through the page's own server action with its checks (a Sales rep can't move another
// rep's lead through Curtis). Anything about a warranty that emails a customer or installer is a card
// that says who gets it, and never goes for a View as demo. Plus the voice call's quiet hang-up (a
// minute) and how tapping Talk again picks up where it left off.
import test, { mock } from 'node:test'
import assert from 'node:assert/strict'
import { setup, fakeFunctions, mail } from '../helpers.mjs'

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
const CLAIM = '44444444-4444-4444-8444-444444444444'
const TRANSFER = '55555555-5555-4555-8555-555555555555'
const DEMO_CO = '66666666-6666-4666-8666-666666666666'
const WARRANTY_TOOL_NAMES = ['set_warranty_status', 'request_warranty_info', 'resend_warranty_info_request', 'update_warranty_claim', 'update_warranty_transfer', 'edit_warranty_details']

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
      warranty_claims: [
        { id: CLAIM, created_at: new Date().toISOString(), name: 'Robin Case', email: 'robin@example.com', phone: '555-0110', order_number: '7001', failure_description: 'Peeling at the front seam', status: 'submitted', resolution_notes: 'Called Robin.', notified_status: null, contractor_id: null },
      ],
      warranty_transfers: [
        { id: TRANSFER, created_at: new Date().toISOString(), new_owner_name: 'Sky Buyer', new_owner_email: 'sky@example.com', new_owner_phone: null, original_owner_email: 'pat@example.com', order_number: '5002', transfer_notes: null, status: 'submitted' },
      ],
      warranty_review_events: [],
      contractors: [{ id: DEMO_CO, name: 'Sample Roofing Co.', import_key: 'demo:jordan@crazyseal.com' }],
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

/**
 * What the registry does with a write before it runs: parse, the card, and whether it's direct (runs
 * at once) or waits for its button. press() is the button: the card's input parsed again, then run.
 */
async function offer(actor, name, raw) {
  const t = tool(name)
  assert.ok(t.allowed(actor), `${name} is offered to this role`)
  const input = t.parse(raw)
  if (typeof input === 'string') return { error: input }
  const card = await t.propose(actor, input, ctx)
  if (typeof card === 'string') return { error: card }
  const direct = typeof t.direct === 'function' ? t.direct(card.input) : Boolean(t.direct)
  return { card, direct, press: () => t.execute(actor, t.parse(card.input), ctx) }
}
const row = (db, table, id) => db.rows(table).find((r) => r.id === id)

test('every new tool is his, and each shows only to roles with its page', () => {
  for (const t of ADMIN_TOOLS) assert.ok(LIVE_TOOLS.includes(t), `${t.name} is one of Curtis Live's tools`)
  const as = (...sections) => ({ kind: 'staff', email: 'x@crazyseal.com', name: 'X', role: 'staff', sections })
  const offered = (actor) => ADMIN_TOOLS.filter((t) => t.allowed(actor)).map((t) => t.name)
  assert.deepEqual(offered(as('help', 'today')), [])
  assert.deepEqual(offered(as('help', 'overview')), ['sales_numbers'])
  assert.deepEqual(offered(as('help', 'applications')), ['update_lead'])
  assert.deepEqual(offered(as('overview', 'sales_reps', 'discounts', 'abandoned', 'leads', 'warranties')), ['sales_numbers', 'sales_rep_standings', 'find_discounts', 'abandoned_carts', 'update_lead', ...WARRANTY_TOOL_NAMES])
  assert.deepEqual(offered(as('help', 'warranties')), WARRANTY_TOOL_NAMES)
  // His voice is told what they're for, in words, and only what the role has.
  assert.deepEqual(adminCapabilities(as('help', 'applications')), ['move dealer applications along'])
  assert.equal(adminCapabilities(as('help')).length, 0)
  const warranties = adminCapabilities(as('help', 'warranties'))
  assert.equal(warranties.length, 3)
  assert.match(warranties[0], /approve one, ask the customer for more \(or send that request again\), mark one doesn’t qualify with a reason, or undo either/)
  assert.match(warranties[1], /claims and transfers .* fix the details/)
  assert.match(warranties[2], /emails a customer or installer .* only with the button on its card \(a spoken yes can’t do it/)
  // A spoken yes presses only quote and ticket cards: never a warranty email's.
  assert.deepEqual(LIVE_TOOLS.filter((t) => t.confirmsCard).map((t) => t.name).sort(), ['confirm_send', 'confirm_ticket'])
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
  // Only admins assign, and Curtis says who has it.
  const assign = await write(mike, 'update_lead', { lead_id: LEE, action: 'assign', rep: 'Amber' })
  assert.equal(assign.ok, false)
  assert.match(assign.error, /^Only an admin can give a lead to a rep or take it from one\. nobody has it \(unclaimed\)/)
  assert.equal(db.rows('leads').find((l) => l.id === LEE).owner_staff_id, null)
  // A rep can't claim another rep's lead through Curtis either: he says whose it is.
  const claim = await write(mike, 'update_lead', { lead_id: DANA, action: 'claim' })
  assert.match(claim.error, /^Amber Zep has it, so it can’t be claimed/)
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

test('taking a lead from the rep who has it is a card that says whose it is, and only over the owner it showed', async () => {
  const db = world('auth-jordan')
  const jordan = await staffActor()
  const t = tool('update_lead')
  // Dana's lead is Amber's. What Jordan was shown is out of date: Curtis changes nothing and says who has it.
  const stale = await t.propose(jordan, t.parse({ lead_id: DANA, action: 'assign', rep: 'Mike', owner_seen: 'unclaimed' }), ctx)
  assert.match(String(stale), /^It changed since you looked: Amber Zep has it now, not unclaimed\./)
  // Shown right: a card (not a direct write) naming Amber, pinned to her.
  const card = await t.propose(jordan, t.parse({ lead_id: DANA, action: 'assign', rep: 'Mike', owner_seen: 'Amber' }), ctx)
  assert.match(card.title, /^Take .* from Amber Zep and give it to Mike\?$/)
  assert.deepEqual(card.lines, [{ label: 'Has it now', value: 'Amber Zep (they’ll see it’s no longer theirs)' }])
  assert.equal(card.input.expect_owner, AMBER)
  assert.equal(t.direct(card.input), false, 'pressed, never direct')
  // Before Jordan presses it, Mike's lead changes hands: the card is pinned to Amber, so it's refused.
  db.rows('leads').find((l) => l.id === DANA).owner_staff_id = MIKE
  const late = await t.execute(jordan, t.parse(card.input), ctx)
  assert.equal(late.ok, false)
  assert.equal(db.rows('leads').find((l) => l.id === DANA).owner_staff_id, MIKE)
  // An unclaimed lead is assigned at once (direct), as on the page.
  const open = await t.propose(jordan, t.parse({ lead_id: LEE, action: 'assign', rep: 'Mike', owner_seen: 'unclaimed' }), ctx)
  assert.equal(open.input.expect_owner, 'none')
  assert.equal(t.direct(open.input), true)
  // An old card with no owner pinned is never run on whoever has it now.
  assert.deepEqual(await t.execute(jordan, { lead_id: LEE, action: 'assign', rep: 'Mike' }, ctx), { ok: false, error: 'Look the lead up again first, so you can say who has it now.' })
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
  // Asking the customer for more is its own tool (request_warranty_info), with what's missing.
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

test('back to To review undoes an approval at once while its certificate email hasn’t gone, or takes back a Doesn’t qualify', async () => {
  const db = world('auth-jordan')
  Object.assign(row(db, 'warranty_registrations', REG), { review_required: true })
  const jordan = await staffActor()
  assert.equal((await (await offer(jordan, 'set_warranty_status', { registration_id: REG, status: 'approved' })).press()).ok, true)
  const certificate = db.rows('outbox').find((j) => j.topic === 'warranty.approved')
  assert.equal(certificate.status, 'pending', 'the certificate email waits to go')
  // The page's Undo approval: it emails nobody, so it happens at once, and the card says what it is.
  const undo = await offer(jordan, 'set_warranty_status', { registration_id: REG, status: 'submitted' })
  assert.equal(undo.direct, true)
  assert.equal(undo.card.title, 'Undo the approval of Pat Owner’s warranty registration?')
  assert.match(undo.card.note, /Only while its certificate email hasn’t gone out/)
  assert.match(undo.card.action, /^Undo the approval of warranty registration/)
  const undone = await undo.press()
  assert.equal(undone.ok, true, undone.error)
  assert.equal(row(db, 'warranty_registrations', REG).status, 'submitted')
  assert.equal(certificate.status, 'dismissed', 'the certificate email is taken back')
  // Doesn't qualify, then put back.
  assert.equal((await write(jordan, 'set_warranty_status', { registration_id: REG, status: 'not_approved', reason: 'A duplicate' })).ok, true)
  const back = await offer(jordan, 'set_warranty_status', { registration_id: REG, status: 'submitted' })
  assert.equal(back.card.title, 'Take back Doesn’t qualify on Pat Owner’s warranty registration?')
  assert.equal((await back.press()).ok, true)
  assert.equal(row(db, 'warranty_registrations', REG).status, 'submitted')
  assert.equal(mail().length, 0)
})

test('Ask for more goes only from its card, which says who gets the email; the same request can go again', async () => {
  const db = world('auth-jordan')
  Object.assign(row(db, 'warranty_registrations', REG), { review_required: true, installer_email: 'chase@roofs.example.com' })
  const jordan = await staffActor()
  const ask = tool('request_warranty_info')
  assert.equal(ask.direct, undefined, 'never a direct write')
  assert.match(String(ask.parse({ registration_id: 'nope', items: ['before_photos'] })), /find_warranties/)
  assert.match(String(ask.parse({ registration_id: REG })), /Say what’s missing/)
  assert.match(String(ask.parse({ registration_id: REG, items: ['sideways'] })), /Say what’s missing/)
  assert.match(String(ask.parse({ registration_id: REG, items: ['other'] })), /Other needs a note/)
  assert.deepEqual(ask.parse({ registration_id: REG, items: ['before_photos', 'before_photos', 'nope'] }), { registration_id: REG, items: ['before_photos'] })
  // Nothing to send again yet.
  assert.match((await offer(jordan, 'resend_warranty_info_request', { registration_id: REG })).error, /isn’t waiting on the customer/)

  const { card, direct, press } = await offer(jordan, 'request_warranty_info', { registration_id: REG, items: ['before_photos', 'after_photos'], note: 'The whole roof, please' })
  assert.equal(direct, false)
  assert.equal(card.title, 'Ask Pat Owner for more on their warranty?')
  assert.equal(card.confirmLabel, 'Send request')
  assert.deepEqual(card.lines, [
    { label: 'Asks for', value: 'Before photos, After photos' },
    { label: 'Note', value: 'The whole roof, please' },
    { label: 'Customer', value: 'Pat Owner <pat@example.com>' },
    { label: 'Installer', value: 'chase@roofs.example.com' },
  ])
  assert.match(card.action, /^Email pat@example\.com and the installer \(chase@roofs\.example\.com\) asking for more/)
  assert.equal(db.rows('outbox').length, 0, 'nothing goes until the button is pressed')
  const done = await press()
  assert.equal(done.ok, true, done.error)
  assert.match(done.message, /It waits in Needs more info/)
  assert.equal(row(db, 'warranty_registrations', REG).status, 'flagged')
  assert.deepEqual(row(db, 'warranty_registrations', REG).info_request, { items: ['before_photos', 'after_photos'], note: 'The whole roof, please' })
  assert.deepEqual(db.rows('outbox').map((j) => j.topic).sort(), ['warranty.info_request', 'warranty.info_request_installer'])

  const again = await offer(jordan, 'resend_warranty_info_request', { registration_id: REG })
  assert.equal(again.direct, false)
  assert.equal(again.card.title, 'Send Pat Owner the same request for more again?')
  assert.equal(again.card.confirmLabel, 'Send again')
  assert.deepEqual(again.card.lines.map((l) => l.label), ['Asks for', 'Note', 'Customer', 'Installer'])
  assert.equal((await again.press()).ok, true)
  assert.equal(db.rows('outbox').filter((j) => j.topic === 'warranty.info_request').length, 2)

  // Once approved, there's nothing to ask for.
  Object.assign(row(db, 'warranty_registrations', REG), { status: 'approved' })
  assert.match((await offer(jordan, 'request_warranty_info', { registration_id: REG, items: ['order_number'] })).error, /already approved/)
})

test('asking for more is refused for one from before the review, and for a View as demo, before any card', async () => {
  const db = world('auth-jordan')
  const jordan = await staffActor()
  // Before the review (review_required isn't true): its certificate went out when it came in.
  assert.match((await offer(jordan, 'request_warranty_info', { registration_id: REG, items: ['before_photos'] })).error, /came in before the review began/)
  // A demo company's registration, or a demo login's address, emails nobody.
  const { DEMO_REFUSAL } = await import('@/lib/contractor/demo')
  Object.assign(row(db, 'warranty_registrations', REG), { review_required: true, contractor_id: DEMO_CO })
  assert.equal((await offer(jordan, 'request_warranty_info', { registration_id: REG, items: ['before_photos'] })).error, DEMO_REFUSAL)
  Object.assign(row(db, 'warranty_registrations', REG), { status: 'flagged', info_request: { items: ['before_photos'], note: null } })
  assert.equal((await offer(jordan, 'resend_warranty_info_request', { registration_id: REG })).error, DEMO_REFUSAL)
  Object.assign(row(db, 'warranty_registrations', REG), { status: 'submitted', info_request: null, contractor_id: null, email: 'owner@demo.crazyseal.invalid' })
  assert.equal((await offer(jordan, 'request_warranty_info', { registration_id: REG, items: ['before_photos'] })).error, DEMO_REFUSAL)
  // Pressed anyway (a card from before), the action's own check refuses it too.
  const pressed = await tool('request_warranty_info').execute(jordan, { registration_id: REG, items: ['before_photos'] }, ctx)
  assert.deepEqual(pressed, { ok: false, error: DEMO_REFUSAL })
  assert.equal(db.rows('outbox').length, 0)
  assert.equal(row(db, 'warranty_registrations', REG).status, 'submitted')
})

test('a claim’s status emails the customer only from its card; notes and Submitted save at once and email nobody', async () => {
  const db = world('auth-jordan')
  const jordan = await staffActor()
  const t = tool('update_warranty_claim')
  assert.match(String(t.parse({ claim_id: 'nope', status: 'resolved' })), /type claim/)
  assert.match(String(t.parse({ claim_id: CLAIM, status: 'fixed' })), /status is one of submitted, in_review, resolved, denied/)
  assert.match(String(t.parse({ claim_id: CLAIM })), /Say what to change/)
  assert.match(String(t.parse({ claim_id: CLAIM, notes: 'a', add_note: 'b' })), /not both/)
  assert.match((await offer(jordan, 'update_warranty_claim', { claim_id: CLAIM, status: 'submitted' })).error, /already Submitted/)

  // Resolved: they haven't been told, so it's a card that names them, whatever the model claimed.
  const resolved = await offer(jordan, 'update_warranty_claim', { claim_id: CLAIM, status: 'resolved', emails_customer: false })
  assert.equal(resolved.direct, false)
  assert.equal(resolved.card.title, 'Move Robin Case’s warranty claim to Resolved?')
  assert.equal(resolved.card.confirmLabel, 'Save and email')
  assert.deepEqual(resolved.card.lines, [
    { label: 'Status', value: 'Submitted → Resolved' },
    { label: 'Emails', value: 'Robin Case <robin@example.com>' },
  ])
  assert.match(resolved.card.note, /emails the customer a short note .* The resolution notes are never sent/)
  assert.equal(mail().length, 0)
  const done = await resolved.press()
  assert.deepEqual(done.ok && done.message, 'Saved and emailed the customer')
  assert.deepEqual(mail().map((m) => m.to), ['robin@example.com'])
  assert.match(mail()[0].subject, /Your warranty claim is resolved \(order 7001\)/)
  const claim = row(db, 'warranty_claims', CLAIM)
  assert.deepEqual([claim.status, claim.notified_status, claim.resolution_notes], ['resolved', 'resolved', 'Called Robin.'])

  // A note now: they were told about Resolved, so it saves at once, adds the line, emails nobody.
  const note = await offer(jordan, 'update_warranty_claim', { claim_id: CLAIM, add_note: 'Sent a new gallon.' })
  assert.equal(note.direct, true)
  assert.equal(note.card.title, 'Save the notes on Robin Case’s warranty claim?')
  assert.match(note.card.note, /already emailed about Resolved/)
  assert.equal((await note.press()).ok, true)
  assert.equal(claim.resolution_notes, 'Called Robin.\nSent a new gallon.')
  // Back to Submitted emails nobody either.
  const back = await offer(jordan, 'update_warranty_claim', { claim_id: CLAIM, status: 'submitted' })
  assert.equal(back.direct, true)
  assert.equal(back.card.note, 'Nothing is emailed.')
  assert.equal((await back.press()).ok, true)
  assert.equal(claim.status, 'submitted')
  assert.equal(mail().length, 1)

  // A save that was offered as emailing nobody, landing when it would email (the claim changed), is refused.
  const quiet = await t.execute(jordan, { claim_id: CLAIM, status: 'denied' }, ctx)
  assert.match(quiet.error, /would email the customer/)
  assert.equal(claim.status, 'submitted')
  assert.equal(mail().length, 1)
})

test('a demo’s claim is never emailed: the card isn’t offered, and a press is refused', async () => {
  const db = world('auth-jordan')
  const jordan = await staffActor()
  const { DEMO_REFUSAL } = await import('@/lib/contractor/demo')
  Object.assign(row(db, 'warranty_claims', CLAIM), { contractor_id: DEMO_CO })
  assert.equal((await offer(jordan, 'update_warranty_claim', { claim_id: CLAIM, status: 'in_review' })).error, DEMO_REFUSAL)
  assert.deepEqual(await tool('update_warranty_claim').execute(jordan, { claim_id: CLAIM, status: 'denied', emails_customer: true }, ctx), { ok: false, error: DEMO_REFUSAL })
  // Its notes are back office: they still save.
  assert.equal((await (await offer(jordan, 'update_warranty_claim', { claim_id: CLAIM, add_note: 'Demo claim.' })).press()).ok, true)
  assert.equal(row(db, 'warranty_claims', CLAIM).status, 'submitted')
  assert.equal(mail().length, 0)
})

test('a transfer’s status and notes save at once and email nobody', async () => {
  const db = world('auth-jordan')
  const jordan = await staffActor()
  const t = tool('update_warranty_transfer')
  assert.equal(t.direct, true)
  assert.match(String(t.parse({ transfer_id: CLAIM.replace('4', 'x') })), /type transfer/)
  assert.match(String(t.parse({ transfer_id: TRANSFER, status: 'resolved' })), /status is one of submitted, processed, denied/)
  assert.match(String(t.parse({ transfer_id: TRANSFER })), /Say what to change/)
  const { card, press } = await offer(jordan, 'update_warranty_transfer', { transfer_id: TRANSFER, status: 'processed', add_note: 'Checked the bill of sale.' })
  assert.equal(card.title, 'Mark Sky Buyer’s warranty transfer Processed?')
  assert.deepEqual(card.lines, [
    { label: 'Status', value: 'Submitted → Processed' },
    { label: 'Transfer notes', value: 'Checked the bill of sale.' },
  ])
  assert.equal(card.note, 'Nothing is emailed.')
  const done = await press()
  assert.equal(done.ok, true)
  assert.equal(done.link.href, `/portal/admin/warranties/?tab=transfers&case=${TRANSFER}#case-${TRANSFER}`)
  const t2 = row(db, 'warranty_transfers', TRANSFER)
  assert.deepEqual([t2.status, t2.transfer_notes], ['processed', 'Checked the bill of sale.'])
  assert.match((await offer(jordan, 'update_warranty_transfer', { transfer_id: TRANSFER, status: 'processed' })).error, /already Processed/)
  // notes replaces them; "" clears them.
  assert.equal((await (await offer(jordan, 'update_warranty_transfer', { transfer_id: TRANSFER, notes: '' })).press()).ok, true)
  assert.equal(t2.transfer_notes, null)
  assert.equal(mail().length + db.rows('outbox').length, 0)
})

test('fixing details changes only the fields asked for, through each record’s own form, and emails nobody', async () => {
  const db = world('auth-jordan')
  Object.assign(row(db, 'warranty_registrations', REG), { phone: '555-0101', order_number: '9001', customer_details: 'RV roof, 30 ft', experience_notes: 'Went on easily', install_type: 'diy', installer_name: null, installer_email: null })
  const jordan = await staffActor()
  const t = tool('edit_warranty_details')
  assert.equal(t.direct, true)
  assert.match(String(t.parse({ type: 'order', id: REG, changes: { phone: '1' } })), /registration, claim or transfer/)
  assert.match(String(t.parse({ type: 'claim', id: CLAIM, changes: { installer_name: 'Chase' } })), /A claim has no installer_name/)
  assert.match(String(t.parse({ type: 'registration', id: REG, changes: { name: '  ' } })), /Name can’t be empty/)
  assert.match(String(t.parse({ type: 'transfer', id: TRANSFER, changes: { new_owner_email: 'sky at example' } })), /New owner email \(sky at example\) doesn’t look like an email address/)
  assert.match(String(t.parse({ type: 'registration', id: REG, changes: { install_type: 'roofer' } })), /diy, contractor or none/)
  assert.match(String(t.parse({ type: 'registration', id: REG, changes: {} })), /Say what to change/)
  assert.match(String(t.parse({ type: 'registration', id: REG, changes: { phone: 5 } })), /phone must be text/)

  const { card, press } = await offer(jordan, 'edit_warranty_details', { type: 'registration', id: REG, changes: { phone: '555-0199', installer_email: 'Chase@Roofs.example.com', install_type: 'contractor' } })
  assert.equal(card.title, 'Fix the details on Pat Owner’s warranty registration?')
  assert.deepEqual(card.lines, [
    { label: 'Phone', value: '555-0101 → 555-0199' },
    { label: 'Installer email', value: '(empty) → chase@roofs.example.com' },
    { label: 'Installed by', value: 'Customer (DIY) → Dealer / contractor' },
  ])
  const done = await press()
  assert.deepEqual([done.ok, done.message], [true, 'Saved: Phone, Installer email, Installed by.'])
  const reg = row(db, 'warranty_registrations', REG)
  assert.deepEqual(
    [reg.name, reg.email, reg.phone, reg.order_number, reg.customer_details, reg.experience_notes, reg.install_type, reg.installer_email],
    ['Pat Owner', 'pat@example.com', '555-0199', '9001', 'RV roof, 30 ft', 'Went on easily', 'contractor', 'chase@roofs.example.com'],
  )
  assert.match((await offer(jordan, 'edit_warranty_details', { type: 'registration', id: REG, changes: { phone: '555-0199' } })).error, /nothing to change/)

  assert.equal((await (await offer(jordan, 'edit_warranty_details', { type: 'claim', id: CLAIM, changes: { order_number: '#7002' } })).press()).ok, true)
  const claim = row(db, 'warranty_claims', CLAIM)
  assert.deepEqual([claim.name, claim.email, claim.order_number, claim.failure_description, claim.status], ['Robin Case', 'robin@example.com', '#7002', 'Peeling at the front seam', 'submitted'])
  assert.equal((await (await offer(jordan, 'edit_warranty_details', { type: 'transfer', id: TRANSFER, changes: { new_owner_phone: '555-0303' } })).press()).ok, true)
  const transfer = row(db, 'warranty_transfers', TRANSFER)
  assert.deepEqual([transfer.new_owner_name, transfer.new_owner_email, transfer.new_owner_phone, transfer.original_owner_email], ['Sky Buyer', 'sky@example.com', '555-0303', 'pat@example.com'])
  assert.equal(mail().length + db.rows('outbox').length, 0)
})

test('a Sales rep has the Warranties page’s buttons through Curtis, no more; without the page, neither Curtis nor the page’s own check lets them', async () => {
  const db = world('auth-mike')
  const mike = await staffActor()
  for (const name of WARRANTY_TOOL_NAMES) assert.ok(tool(name).allowed(mike), name)
  assert.equal((await write(mike, 'update_warranty_transfer', { transfer_id: TRANSFER, status: 'processed' })).ok, true)
  // Warranties switched off for Sales reps: the tools aren't offered, and a call that got through
  // anyway stops at the action's own requirePortalAdmin('warranties').
  db.tables.admin_role_permissions = [{ section: 'warranties', role: 'sales_rep', allowed: false }]
  clearAdminCache()
  const without = await staffActor()
  assert.ok(!without.sections.includes('warranties'))
  for (const name of WARRANTY_TOOL_NAMES) assert.equal(tool(name).allowed(without), false, name)
  await assert.rejects(tool('update_warranty_transfer').execute(without, { transfer_id: TRANSFER, status: 'denied' }, ctx), /NEXT_REDIRECT \/portal\/admin\/no-access\/\?section=warranties/)
  await assert.rejects(tool('edit_warranty_details').execute(without, { type: 'claim', id: CLAIM, changes: { phone: '1' } }, ctx), /NEXT_REDIRECT/)
  assert.equal(row(db, 'warranty_transfers', TRANSFER).status, 'processed')
  assert.equal(row(db, 'warranty_claims', CLAIM).phone, '555-0110')
})

test('Curtis passes the status he showed: changed since, there’s no card and nothing done; he says who changed it and asks, and only a yes goes ahead', async () => {
  const db = world('auth-jordan')
  const reg = db.rows('warranty_registrations')[0]
  Object.assign(reg, { review_required: true })
  const jordan = await staffActor()
  const t = tool('set_warranty_status')
  // He reads the status off find_warranties as its label, or its key.
  assert.equal(t.parse({ registration_id: REG, status: 'approved', seen_status: 'To review' }).seen_status, 'submitted')
  assert.equal(t.parse({ registration_id: REG, status: 'approved', seen_status: "Doesn't qualify", anyway: true }).seen_status, 'not_approved')
  assert.equal(t.parse({ registration_id: REG, status: 'approved', seen_status: 'not_approved', anyway: true }).anyway, true)
  assert.match(String(t.parse({ registration_id: REG, status: 'approved', seen_status: 'sideways' })), /seen_status is the status find_warranties showed/)
  assert.equal(t.parse({ registration_id: REG, status: 'approved' }).seen_status, undefined, 'without it, as before')

  // Curtis showed it To review; Mike (a Sales rep) marked it Doesn't qualify on the page since.
  Object.assign(reg, { status: 'not_approved', not_approved_reason: { note: 'Looks like a repair' } })
  db.rows('warranty_review_events').push({ id: 'e1', registration_id: REG, kind: 'not_approved', actor_type: 'staff', actor_email: 'mike@crazyseal.com', actor_name: 'Mike Ward', note: 'Looks like a repair', detail: {}, created_at: new Date(Date.now() - 2 * 60_000).toISOString() })
  const told = await t.propose(jordan, t.parse({ registration_id: REG, status: 'approved', seen_status: 'To review' }), ctx)
  assert.equal(typeof told, 'string', 'no card')
  assert.match(told, /^Not done, and no card: Pat Owner’s registration changed since you showed it\. Mike Ward marked this Doesn’t qualify 2 minutes ago: “Looks like a repair”\. It’s Doesn’t qualify now\. Tell them that, and ask whether to approve it anyway\. Only if they say yes, call set_warranty_status again with seen_status "not_approved" and anyway true\.$/)
  assert.equal(reg.status, 'not_approved')
  assert.equal(db.rows('outbox').length, 0)
  // Back to To review (a direct write): the same, nothing done.
  const back = await write(jordan, 'set_warranty_status', { registration_id: REG, status: 'submitted', seen_status: 'To review' })
  assert.equal(back.ok, false)
  assert.match(back.error, /ask whether to put it back in To review anyway/)
  assert.equal(reg.status, 'not_approved')

  // They said yes: the approval is still a card ("Approve and email"), pressed to go ahead.
  const card = await t.propose(jordan, t.parse({ registration_id: REG, status: 'approved', seen_status: 'not_approved', anyway: true }), ctx)
  assert.equal(card.confirmLabel, 'Approve and email')
  assert.equal(t.direct(card.input), false)
  assert.match(card.action, /after being told someone else had changed it/)
  // Before it's pressed, Mike puts it back in To review: the press is refused, and says so.
  Object.assign(reg, { status: 'submitted' })
  db.rows('warranty_review_events').push({ id: 'e2', registration_id: REG, kind: 'reopened', actor_type: 'staff', actor_email: 'mike@crazyseal.com', actor_name: 'Mike Ward', note: null, detail: { back_to: 'submitted' }, created_at: new Date().toISOString() })
  const pressed = await t.execute(jordan, card.input, ctx)
  assert.deepEqual(pressed, { ok: false, error: 'Mike Ward put this back in To review just now.' })
  assert.equal(reg.status, 'submitted')
  assert.equal(db.rows('outbox').length, 0)
  // Shown as it is now, it goes through when pressed.
  const fresh = await t.propose(jordan, t.parse({ registration_id: REG, status: 'approved', seen_status: 'To review' }), ctx)
  assert.equal((await t.execute(jordan, fresh.input, ctx)).ok, true)
  assert.equal(reg.status, 'approved')
  assert.ok(db.rows('outbox').some((j) => j.topic === 'warranty.approved'))
  // Already approved by someone else: nothing to ask, just say so.
  const late = await t.propose(jordan, t.parse({ registration_id: REG, status: 'not_approved', reason: 'A repair', seen_status: 'To review' }), ctx)
  assert.match(late, /^Not done: Pat Owner’s registration changed since you showed it\. You approved this just now\. It’s Approved now, so you can’t mark it Doesn’t qualify from here\. Tell them\.$/)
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
  // A warranty email's card is pressed: his voice says so instead of taking a yes for it.
  assert.match(fresh, /anything about a warranty that emails a customer or installer, and refunds and cancels\. When your background work says to press one, tell Amber to press it on the screen/)
})

test('asking for more also passes the status Curtis showed: changed since, no card, and he says who changed it', async () => {
  const db = world('auth-jordan')
  const reg = row(db, 'warranty_registrations', REG)
  Object.assign(reg, { review_required: true })
  const jordan = await staffActor()
  const t = tool('request_warranty_info')
  assert.equal(t.parse({ registration_id: REG, items: ['before_photos'], seen_status: 'To review' }).seen_status, 'submitted')
  assert.match(String(t.parse({ registration_id: REG, items: ['before_photos'], seen_status: 'sideways' })), /seen_status is the status find_warranties showed/)
  // Shown To review; Mike marked it Doesn't qualify since.
  Object.assign(reg, { status: 'not_approved', not_approved_reason: { note: 'Looks like a repair' } })
  db.rows('warranty_review_events').push({ id: 'e9', registration_id: REG, kind: 'not_approved', actor_type: 'staff', actor_email: 'mike@crazyseal.com', actor_name: 'Mike Ward', note: 'Looks like a repair', detail: {}, created_at: new Date(Date.now() - 60_000).toISOString() })
  const told = await t.propose(jordan, t.parse({ registration_id: REG, items: ['before_photos'], seen_status: 'To review' }), ctx)
  assert.equal(typeof told, 'string', 'no card')
  assert.match(told, /^Not done, and no card: Pat Owner’s registration changed since you showed it\. Mike Ward marked this Doesn’t qualify .*ask whether to ask the customer for more anyway/)
  assert.equal(db.rows('outbox').length, 0)
  // They said yes: a card, and pressing it sends the request.
  const card = await t.propose(jordan, t.parse({ registration_id: REG, items: ['before_photos'], seen_status: 'not_approved', anyway: true }), ctx)
  assert.equal(card.confirmLabel, 'Send request')
  const done = await t.execute(jordan, t.parse(card.input), ctx)
  assert.equal(done.ok, true, done.error)
  assert.equal(reg.status, 'flagged')
})
