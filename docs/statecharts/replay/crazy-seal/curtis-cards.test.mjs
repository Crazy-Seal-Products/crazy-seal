// Replays the CurtisCards model's paths (docs/statecharts/curtis-cards) against Crazy Seal's real
// code: the portal's and the admin's confirm routes, decideAction and claimAction, the contractor
// portal Curtis's request and reply tools, createTicket and linkAttachments, the request thread's
// read mark, View as (view-as.ts), a New contractor demo's login, Curtis Live's spoken yes
// (confirm_ticket), and checkBeforeTurn with chargeUsage. Fake database, fake Gmail (every email is
// recorded, none sent), fake staff sign-in; no AI model is called.
//
// A race is played by holding queries in the fake database (meetAt, pauseAt) in the order of the
// model's trace. Tests named "holds" assert a rule; one named "breaks" asserts what the code does
// today where a rule breaks (it fails once that is changed, so turn it round then).
// Run with: node --import ./curtis-cards.register.mjs --test curtis-cards.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { request, setup } from '../../../../tests/helpers.mjs'

process.chdir(path.resolve(import.meta.dirname, '../../../..'))
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'publishable'
delete process.env.PORTAL_ADMIN_USERS
delete process.env.EMAIL_CAPTURE_DIR
process.env.SUPABASE_SECRET_KEY ||= 'replay-only-secret'
// Curtis counts as set up (checkBeforeTurn asks), but no model is ever called: helpers.mjs's fetch
// refuses every network call, and the replay never runs a turn.
for (const k of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'VERCEL', 'VERCEL_OIDC_TOKEN', 'CURTIS', 'CURTIS_PORTAL', 'AI_DEALER_MODEL']) delete process.env[k]
process.env.AI_GATEWAY_API_KEY = 'replay-only-not-a-key'

const { DEALER_TOOLS } = await import('@/lib/agent/dealer/tools')
const { contractorActor, CURTIS_DEALER } = await import('@/lib/agent/dealer/agent')
const { CURTIS_DEALER_PROMPT_VERSION } = await import('@/lib/agent/dealer/prompt')
const { visibleTools } = await import('@/lib/agent/registry')
const { saveProposal } = await import('@/lib/agent/actions')
const { LIVE_TOOLS } = await import('@/lib/agent/live/tools')
const { checkBeforeTurn, chargeUsage, forgetAgentSettings } = await import('@/lib/agent/limits')
const { createSession } = await import('@/lib/pro/auth')
const { startViewAs } = await import('@/lib/pro/view-as')
const { getPortalAdmin } = await import('@/lib/portal/admin/auth')
const { addTicketReply, getTicket } = await import('@/lib/support/tickets')
const { signAttachment } = await import('@/lib/support/attachments')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')
const { POST: confirmPortal } = await import('@/app/api/portal/curtis/actions/[id]/route')
const { POST: confirmAdmin } = await import('@/app/api/admin/curtis/actions/[id]/route')
const { GET: openThread } = await import('@/app/api/pro/support/tickets/[id]/route')
const { GET: reopenChat } = await import('@/app/api/portal/curtis/chat/route')

const US = '11111111-1111-4111-8111-111111111111'
const DEMO_CO = '33333333-3333-4333-8333-333333333333'
const OWNER = 'aaaaaaaa-0000-4000-8000-000000000001'
const MEMBER = 'aaaaaaaa-0000-4000-8000-000000000002'
const OTHER = 'aaaaaaaa-0000-4000-8000-000000000009'
const DEMO = 'aaaaaaaa-0000-4000-8000-0000000000de'
const OWNER_EMAIL = 'chase@roadside.test'
const DEMO_EMAIL = 'sam.k3x9@demo.crazyseal.invalid'
const STAFF_EMAIL = 'dana@crazyseal.com'
const CHAT = 'c0ffee00-0000-4000-8000-000000000001'
const TICKET = 'dddddddd-0000-4000-8000-000000000051'

const company = (id, name, extra = {}) => ({
  id, slug: name.toLowerCase().replace(/\W+/g, '-'), segment: 'rv', company: name, first_name: 'Chase', last_name: 'Stiver', email: `office@${id.slice(0, 4)}.test`,
  phone: null, is_listed: true, edited_fields: [], shopify_customer_ids: [], unlinked_customer_ids: [], import_key: null, created_at: '2024-01-01T00:00:00Z', updated_at: '2024-01-01T00:00:00Z', ...extra,
})
const user = (id, email, name) => ({ id, email, display_name: name, business_name: null, phone: null, shopify_customer_id: null, password_hash: 'x', created_at: '2024-01-01' })
const quote = (id, contractor, number, by) => ({
  id, number, token: `t-${id}`, audience: 'contractor', source: 'portal', contractor_id: contractor, project_id: null, created_by_pro_user: by, name: `Buyer ${number}`, email: 'b@example.com',
  inputs: {}, revision: 1, lines: [], subtotal_full: 100, discount_pct: 0, discount_total: 0, shipping: 'free', total: 1234.5, priced_at: '2026-12-10T00:00:00Z', expires_at: '2099-01-01T00:00:00Z', status: 'open', created_at: '2026-12-10T00:00:00Z',
})

/** Roadside RV Repair: Chase owns it; Mia is a Team member with Build and save quotes (and See prices) switched on. A demo company too. */
async function world(as = OWNER, extra = {}) {
  resetLocalRateLimits()
  forgetAgentSettings()
  const db = setup({
    tables: {
      pro_users: [user(OWNER, OWNER_EMAIL, 'Chase Stiver'), user(MEMBER, 'mia@roadside.test', 'Mia Member'), user(OTHER, 'gus@gulf.test', 'Gus Gulf'), { ...user(DEMO, DEMO_EMAIL, 'Sam Sample'), password_hash: null }],
      pro_sessions: [],
      pro_magic_links: [],
      contractors: [company(US, 'Roadside RV Repair'), company(DEMO_CO, 'Sample Roofing Co.', { is_listed: false, import_key: `demo:${STAFF_EMAIL}` })],
      contractor_members: [
        { pro_user_id: OWNER, contractor_id: US, role: 'owner', status: 'active', access: null, created_at: '2024-01-01' },
        { pro_user_id: MEMBER, contractor_id: US, role: 'member', status: 'active', access: ['quotes', 'prices'], created_at: '2024-01-02' },
        { pro_user_id: DEMO, contractor_id: DEMO_CO, role: 'owner', status: 'active', access: null, created_at: '2026-12-14' },
      ],
      contractor_customers: [],
      contractor_projects: [
        { id: 'p-mia', contractor_id: US, name: 'Hilltop RV Park', stage: 'quoted', value: 5400, assigned_to: MEMBER, created_by: MEMBER, customer_id: null, source: null, install_step: null, roof_type: 'RV', sqft: 300, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-02T00:00:00Z' },
      ],
      contractor_activity: [],
      quotes: [quote('q-owner', US, 'Q-2002', OWNER), quote('q-mia', US, 'Q-2003', MEMBER)],
      ai_conversations: [],
      ai_messages: [],
      agent_actions: [],
      agent_audit: [],
      agent_settings: [],
      support_tickets: [],
      support_messages: [],
      support_attachments: [],
      support_reviewers: [{ staff_email: 'support@crazyseal.com' }],
      rate_limits: [],
      staff: [{ id: 'staff-dana', auth_user_id: 'auth-dana', name: 'Dana Dev', email: STAFF_EMAIL, role: 'developer', is_active: true }],
      admin_role_permissions: [],
      admin_access_log: [],
      admin_view_as_log: [],
      ...extra,
    },
    // As in 059: one row per uploaded file.
    unique: { support_attachments: [['s3_key']] },
  })
  // support_tickets.number is a sequence, and a new request starts open with nothing unread (019).
  let number = 100
  db.hooks.before.push(({ table, op, query }) => {
    if (table === 'support_tickets' && op === 'insert') query.payload = query.payload.map((r) => ({ number: ++number, status: 'new', pro_unread: false, ...r }))
  })
  if (as) globalThis.__cs.cookies.set('cs_pro_session', await createSession(as))
  return db
}

const signIn = async (id) => globalThis.__cs.cookies.set('cs_pro_session', await createSession(id))
const ctx = (conversationId = CHAT, attachments = []) => ({ agent: 'curtis-dealer', conversationId, page: { path: '/portal/support/', label: 'Crazy Curtis' }, attachments, turns: [], browser: { userAgent: '', viewport: '', timeZone: '' }, limits: {}, logDecision: () => {} })
const tool = (name) => DEALER_TOOLS.find((t) => t.name === name)

/** A photo the account uploaded through /api/portal/curtis/uploads: its signed handle. */
function photo(name, email = OWNER_EMAIL) {
  const key = `user-uploads/support/2026/12/${name}-${randomUUID()}.jpg`
  return signAttachment({ key, url: `https://cdn.test/${key}`, kind: 'screenshot', mime: 'image/jpeg', bytes: 2048, durationMs: null, source: 'camera', pagePath: '/portal/support/', by: email, exp: Math.floor(Date.now() / 1000) + 3600 })
}
const keyOf = (handle) => JSON.parse(Buffer.from(handle.split('.')[0], 'base64url').toString()).key

/** The account's own Curtis chat. */
function chat(db, proUserId, id = CHAT) {
  if (!db.tables.ai_conversations.some((c) => c.id === id)) db.tables.ai_conversations.push({ id, assistant: 'dealer', pro_user_id: proUserId, prompt_version: CURTIS_DEALER_PROMPT_VERSION, title: 'Help', last_message_at: new Date().toISOString() })
}

/** A request card as the chat saves it (open_support_request's propose, then saveProposal), with these photos in the tray. */
async function requestCard(db, { subject = 'Order #1201 came with a dented pail', photos = [], minutes = 30 } = {}) {
  const actor = await contractorActor()
  chat(db, actor.proUserId)
  const send = tool('open_support_request')
  const proposal = await send.propose(actor, send.parse({ subject, details: 'The 5 gallon pail is dented and leaking.' }), ctx(CHAT, photos))
  const saved = await saveProposal({ agent: CURTIS_DEALER.id, conversationId: CHAT, actor, tool: 'open_support_request', risk: 'write', proposal, minutes })
  assert.equal(saved.ok, true)
  return saved.row.id
}

const press = (route, id, body = { decision: 'confirm' }) => route(request(`/api/portal/curtis/actions/${id}/`, { method: 'POST', body }), { params: Promise.resolve({ id }) })
const card = (db, id) => db.tables.agent_actions.find((a) => a.id === id)
const teamMail = () => globalThis.__cs.mail.filter((m) => /\[Support #/.test(m.subject))

/** Holds each of the first n queries that match until all n have arrived (the model's interleaving). */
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

/** Holds the first matching query until released: `reached` resolves when it arrives. */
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

const claimWrite = ({ table, op, query }) => table === 'agent_actions' && op === 'update' && query.payload?.status === 'running'

// ── Cards run at most once, only for their own account, never after Cancel or expiry ──

test('holds RunsAtMostOnce: two tabs (or a double press, or a retried request) pressing one card send one request', async () => {
  const db = await world()
  const id = await requestCard(db)
  // Both presses pass every read (the route's, decideAction's) before either claims the card.
  meetAt(db, 2, claimWrite)
  const [a, b] = await Promise.all([press(confirmPortal, id), press(confirmPortal, id)])
  assert.deepEqual([a.status, b.status].sort(), [200, 409])
  assert.equal(db.tables.support_tickets.length, 1, 'one request')
  assert.equal(teamMail().length, 1, 'the team is emailed once')
  assert.equal(card(db, id).status, 'done')
  // A retry later finds it done.
  assert.equal((await press(confirmPortal, id)).status, 409)
  assert.equal(db.tables.support_tickets.length, 1)
})

test('holds CancelledNeverRuns and ExpiredNeverRuns: a cancelled card, one cancelled while a press is on its way, and an expired card send nothing', async () => {
  const db = await world()
  const cancelled = await requestCard(db)
  assert.equal((await press(confirmPortal, cancelled, { decision: 'cancel' })).status, 200)
  assert.equal((await press(confirmPortal, cancelled)).status, 409)

  // The press has read the card; Cancel lands before its claim.
  const racing = await requestCard(db, { subject: 'Second one' })
  const held = pauseAt(db, claimWrite)
  const pressing = press(confirmPortal, racing)
  await held.reached
  assert.equal((await press(confirmPortal, racing, { decision: 'cancel' })).status, 200)
  held.release()
  assert.equal((await pressing).status, 409)

  const old = await requestCard(db, { subject: 'Third one', minutes: -1 })
  const res = await press(confirmPortal, old)
  assert.equal(res.status, 409)
  assert.match((await res.json()).error, /expired/)
  assert.equal(card(db, old).status, 'expired')
  assert.equal(db.tables.support_tickets.length, 0, 'nothing was sent')
  assert.equal(teamMail().length, 0)
})

test('holds OnlyItsPersonRuns: a contractor’s card is pressed only by its account on the portal’s route; a Curtis Live card never through the portal', async () => {
  const db = await world()
  const id = await requestCard(db)
  // Another account,
  await signIn(OTHER)
  assert.equal((await press(confirmPortal, id)).status, 404)
  // and a staff member whose staff email is the account's, on the admin's route.
  db.tables.staff.push({ id: 'staff-chase', auth_user_id: 'auth-chase', name: 'Chase', email: OWNER_EMAIL, role: 'developer', is_active: true })
  globalThis.__cs.staffUserId = 'auth-chase'
  assert.equal((await press(confirmAdmin, id)).status, 404)
  assert.equal(db.tables.support_tickets.length, 0)

  // A Curtis Live card of Chase's (staff), pressed through the portal by his Pro Hub account (same email).
  const live = { ...card(db, id), id: randomUUID(), agent: 'curtis-live', conversation_id: CHAT, tool: 'file_ticket', actor_role: 'developer' }
  db.tables.agent_actions.push(live)
  await signIn(OWNER)
  assert.equal((await press(confirmPortal, live.id)).status, 404)
  assert.equal(card(db, live.id).status, 'proposed')
  delete globalThis.__cs.staffUserId
})

test('breaks ViewAsCardsStayWithStaff (nit): the account’s own card can be pressed by staff in View as of it, and goes as theirs', async () => {
  const db = await world()
  const id = await requestCard(db)
  assert.equal(card(db, id).view_as_admin, null, 'proposed to the account itself')
  // Dana opens View as of Roadside RV Repair: the portal is Chase's account.
  globalThis.__cs.cookies.delete('cs_pro_session')
  globalThis.__cs.staffUserId = 'auth-dana'
  assert.ok(await startViewAs(await getPortalAdmin(), { contractorId: US }))
  assert.equal((await contractorActor()).viewAs?.adminEmail, STAFF_EMAIL)
  // Neither confirm route compares view_as_admin, so her press runs the account's card.
  const res = await press(confirmPortal, id)
  assert.equal(res.status, 200)
  assert.equal(db.tables.support_tickets.length, 1)
  assert.match(db.tables.support_messages.at(-1).body, /Filed by Crazy Seal staff \(Dana Dev, dana@crazyseal\.com\)/)
  delete globalThis.__cs.staffUserId
})

test('breaks ViewAsCardsStayWithStaff (nit): a request’s thread names staff’s View as chat, which the account can then open and press', async () => {
  const db = await world(null)
  globalThis.__cs.staffUserId = 'auth-dana'
  assert.ok(await startViewAs(await getPortalAdmin(), { contractorId: US }))
  // Staff, in View as, send one request from Curtis and leave a second card waiting.
  const sent = await requestCard(db, { subject: 'Price check' })
  assert.equal((await press(confirmPortal, sent)).status, 200)
  const waiting = await requestCard(db, { subject: 'Tote price too' })
  assert.equal(card(db, waiting).view_as_admin, STAFF_EMAIL)
  // View as ends; Chase signs in to his own portal.
  globalThis.__cs.cookies = new Map()
  delete globalThis.__cs.staffUserId
  await signIn(OWNER)
  const ticket = db.tables.support_tickets[0]
  const thread = await (await openThread(request(`/api/pro/support/tickets/${ticket.id}/`), { params: Promise.resolve({ id: ticket.id }) })).json()
  assert.equal(thread.ticket.conversationId, CHAT, 'the thread gives the chat it came from')
  const opened = await reopenChat(request(`/api/portal/curtis/chat/?conversationId=${CHAT}`))
  assert.equal(opened.status, 200, 'staff’s View as chat opens for the account')
  const view = await opened.json()
  assert.ok(view.cards.some((c) => c.id === waiting && c.status === 'proposed'))
  assert.equal((await press(confirmPortal, waiting)).status, 200, 'and its waiting card runs for the account')
  assert.equal(db.tables.support_tickets.length, 2)
  assert.doesNotMatch(db.tables.support_messages.at(-1).body, /Crazy Seal staff/, 'sent as the account’s own')
})

test('holds DemoSendsNothing: in View as of a New contractor demo, a request card reaches nobody', async () => {
  const db = await world(null)
  globalThis.__cs.staffUserId = 'auth-dana'
  assert.ok(await startViewAs(await getPortalAdmin(), { contractorId: DEMO_CO }))
  const actor = await contractorActor()
  assert.equal(actor.email, DEMO_EMAIL)
  const id = await requestCard(db, { photos: [photo('roof', DEMO_EMAIL)] })
  const res = await press(confirmPortal, id)
  assert.equal(res.status, 400)
  assert.match((await res.json()).error, /demo company, so nothing leaves it/)
  assert.equal(card(db, id).status, 'failed')
  assert.equal((await press(confirmPortal, id)).status, 409, 'and it can’t be pressed again')
  // The demo has no requests, so a reply card has nothing to go on.
  assert.match(await tool('reply_to_support_request').scope(actor, { number: 1, reply: 'hi' }), /isn’t one of theirs/)
  assert.equal(db.tables.support_tickets.length, 0)
  assert.equal(db.tables.support_attachments.length, 0)
  assert.equal(globalThis.__cs.mail.length, 0, 'no email')
  delete globalThis.__cs.staffUserId
})

// ── A request goes with its photos ──

test('holds NoPhotoLost (fixed): two cards sharing a photo, pressed at once, put every photo on a request', async () => {
  const db = await world()
  const [p1, p2] = [photo('pail'), photo('label')]
  const k1 = await requestCard(db, { subject: 'Dented pail', photos: [p1] })
  const k2 = await requestCard(db, { subject: 'Wrong label', photos: [p1, p2] })
  // The model's trace: both requests are made, and both read which photos are on a request
  // already (none) before either inserts its own.
  meetAt(db, 2, ({ table, op }) => table === 'support_attachments' && op === 'select')
  const [a, b] = await Promise.all([press(confirmPortal, k1), press(confirmPortal, k2)])
  assert.equal(a.status, 200)
  assert.equal(b.status, 200)
  const ticketOf = (k) => db.tables.support_tickets.find((t) => t.subject === (k === k1 ? 'Dented pail' : 'Wrong label')).id
  const on = (h) => db.tables.support_attachments.filter((r) => r.s3_key === keyOf(h)).map((r) => r.ticket_id)
  assert.deepEqual(on(p1), [ticketOf(k1)], 'the shared photo stays on the request that took it first')
  assert.deepEqual(on(p2), [ticketOf(k2)], 'the second request keeps the photo only it had')
  // Each card says what went with its own request.
  assert.match((await b.json()).message, /with 1 photo\./)
})

test('holds: a request sent after another took its photo says so, and keeps the rest', async () => {
  const db = await world()
  const [p1, p2] = [photo('pail'), photo('label')]
  const k1 = await requestCard(db, { subject: 'Dented pail', photos: [p1] })
  assert.match((await (await press(confirmPortal, k1)).json()).message, /with 1 photo\./)
  const k2 = await requestCard(db, { subject: 'Wrong label', photos: [p1, p2] })
  const res = await (await press(confirmPortal, k2)).json()
  assert.equal(db.tables.support_attachments.length, 2)
  assert.match(res.message, /with 1 photo\./)
})

// ── Read marks ──

test('holds UnreadUntilShown: a staff reply that lands while the account opens the request stays unread', async () => {
  const db = await world(OWNER, {
    support_tickets: [{ id: TICKET, number: 51, kind: 'dealer_support', status: 'waiting', subject: 'Dented pail', pro_user_id: OWNER, pro_unread: true, priority: 'normal', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-02T00:00:00Z', last_reply_at: '2026-12-02T00:00:00Z' }],
    support_messages: [{ id: randomUUID(), ticket_id: TICKET, author_type: 'staff', author_name: 'Amber', body: 'We’ll send a new pail.', internal: false, created_at: '2026-12-02T00:00:00Z' }],
  })
  const actor = await contractorActor()
  // Curtis shows the request (get_support_request); its clear waits while a second reply lands.
  const held = pauseAt(db, ({ table, op, query }) => table === 'support_tickets' && op === 'update' && query.payload?.pro_unread === false)
  const showing = tool('get_support_request').run(actor, { number: 51 }, ctx())
  await held.reached
  await addTicketReply(await getTicket(TICKET), { authorType: 'staff', name: 'Amber', email: 'amber@crazyseal.com', body: 'It ships Monday.' })
  held.release()
  assert.doesNotMatch(await showing, /ships Monday/, 'they were shown the first reply only')
  assert.equal(db.tables.support_tickets[0].pro_unread, true, 'the new reply stays unread')
  // Opening it again on the Crazy Curtis page shows it, and marks it read.
  const thread = await (await openThread(request(`/api/pro/support/tickets/${TICKET}/`), { params: Promise.resolve({ id: TICKET }) })).json()
  assert.ok(thread.messages.some((m) => /ships Monday/.test(m.body)))
  assert.equal(db.tables.support_tickets[0].pro_unread, false)
})

test('holds ViewAsNeverMarksRead: staff in View as open the request in Curtis and on the page; it stays unread', async () => {
  const db = await world(null, {
    support_tickets: [{ id: TICKET, number: 51, kind: 'dealer_support', status: 'waiting', subject: 'Dented pail', pro_user_id: OWNER, pro_unread: true, priority: 'normal', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-02T00:00:00Z', last_reply_at: '2026-12-02T00:00:00Z' }],
    support_messages: [{ id: randomUUID(), ticket_id: TICKET, author_type: 'staff', author_name: 'Amber', body: 'We’ll send a new pail.', internal: false, created_at: '2026-12-02T00:00:00Z' }],
  })
  globalThis.__cs.staffUserId = 'auth-dana'
  assert.ok(await startViewAs(await getPortalAdmin(), { contractorId: US }))
  const actor = await contractorActor()
  assert.ok(actor.viewAs)
  assert.match(await tool('get_support_request').run(actor, { number: 51 }, ctx()), /new pail/)
  const res = await openThread(request(`/api/pro/support/tickets/${TICKET}/`), { params: Promise.resolve({ id: TICKET }) })
  assert.equal(res.status, 200)
  assert.equal(db.tables.support_tickets[0].pro_unread, true)
  delete globalThis.__cs.staffUserId
})

// ── Team members, and access turned off between the card and the press ──

test('holds (fixed): a Team member’s Curtis looks up what their switches open, as their pages do', async () => {
  await world(MEMBER)
  const actor = await contractorActor()
  assert.equal(actor.contractorRole, 'member')
  const names = visibleTools(DEALER_TOOLS, actor, null).map((t) => t.name)
  for (const n of ['my_quotes', 'my_prices']) assert.ok(names.includes(n), `Build and save quotes and See prices are on, so ${n}`)
  for (const n of ['my_orders', 'my_customers', 'my_team']) assert.ok(!names.includes(n), `not switched on (or owners only): no ${n}`)
  const quotes = JSON.parse(await tool('my_quotes').run(actor, tool('my_quotes').parse({}), ctx()))
  assert.deepEqual(quotes.showing.map((q) => q.number), ['Q-2003'], 'their own quotes only (See everyone’s work is off)')
})

test('holds (fixed): a Team member with Jobs on and See prices off gets their jobs from Curtis, without what they’re worth', async () => {
  const db = await world(MEMBER)
  db.tables.contractor_members.find((m) => m.pro_user_id === MEMBER).access = ['pipeline']
  const actor = await contractorActor()
  const names = visibleTools(DEALER_TOOLS, actor, null).map((t) => t.name)
  assert.ok(names.includes('my_projects') && !names.includes('my_quotes') && !names.includes('my_prices'))
  const jobs = await tool('my_projects').run(actor, tool('my_projects').parse({}), ctx())
  assert.match(jobs, /Hilltop RV Park/)
  assert.doesNotMatch(jobs, /\$/, 'no amount, not even $0.00')
  const home = await tool('my_dashboard').run(actor, tool('my_dashboard').parse({}), ctx())
  assert.match(home, /1 open project/)
  assert.doesNotMatch(home, /\$/)
  // With See prices on, the value is there, as on their Pipeline page.
  db.tables.contractor_members.find((m) => m.pro_user_id === MEMBER).access = ['pipeline', 'prices']
  assert.match(await tool('my_projects').run(await contractorActor(), tool('my_projects').parse({}), ctx()), /\$5,400\.00/)
})

test('holds: no switch gates a request, so a card proposed before access was turned off still goes, and says where they are now', async () => {
  const db = await world(MEMBER)
  const id = await requestCard(db)
  db.tables.contractor_members.find((m) => m.pro_user_id === MEMBER).status = 'disabled'
  assert.equal((await press(confirmPortal, id)).status, 200)
  assert.match(db.tables.support_messages.at(-1).body, /Personal portal \(not on a company team\)/)
})

// ── Curtis Live: a spoken yes, sent again ──

const STAFF = { kind: 'staff', email: STAFF_EMAIL, name: 'Dana Dev', role: 'developer', sections: ['help', 'support'], viewAs: null }
const LIVE_CHAT = 'c0ffee00-0000-4000-8000-0000000000f1'
function ticketCard(db, title) {
  const row = {
    id: randomUUID(), agent: 'curtis-live', conversation_id: LIVE_CHAT, actor_email: STAFF_EMAIL, actor_role: 'developer', view_as_admin: null, tool: 'file_ticket', risk: 'write',
    input: { title, details: `${title}, on the Orders page.`, kind: 'bug', urgency: 'urgent', attachments: [], page: { path: '/portal/admin/live/', label: 'Curtis Live' }, browser: null, classified: null },
    summary: { title: 'File this ticket?', lines: [], confirmLabel: 'File ticket', action: `File a ticket titled “${title}”` },
    status: 'proposed', result: null, error: null, created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 600_000).toISOString(), decided_at: null,
  }
  db.tables.agent_actions.push(row)
  return row
}
/** One hand-off of "yes, file it": the cards on screen before the words began, and the ticket card on screen now. */
async function yes(db, cardsSeen, onScreen) {
  const t = LIVE_TOOLS.find((x) => x.name === 'confirm_ticket')
  const live = { work: [], files: [], emit: () => {}, panel: () => {}, card: () => {}, proposedThisTurn: new Set(), voice: { cardsSeen }, ticketReview: onScreen ? { id: onScreen.id, kind: 'bug', urgency: 'urgent', attachments: [] } : undefined }
  const c = { agent: 'curtis-live', conversationId: LIVE_CHAT, page: { path: '/portal/admin/live/', label: 'Curtis Live' }, attachments: [], turns: [], browser: { userAgent: '', viewport: '', timeZone: '' }, limits: {}, logDecision: () => {}, live }
  const proposal = await t.propose(STAFF, t.parse({}), c)
  if (typeof proposal === 'string') return { refused: proposal }
  return t.execute(STAFF, t.parse(proposal.input), c)
}

test('holds YesAfterTheCard and OneYesOneCard: a yes sent again never presses a card that came after its words', async () => {
  const db = await world(null, { ai_conversations: [{ id: LIVE_CHAT, assistant: 'staff', staff_email: STAFF_EMAIL, prompt_version: 'curtis-live-test', title: 'Live' }] })
  const k1 = ticketCard(db, 'Refund button missing')
  // Said after K1 was on screen: it files K1.
  const first = await yes(db, [k1.id], k1)
  assert.equal(first.ok, true, first.error ?? first.refused)
  assert.equal(db.tables.support_tickets.length, 1)
  // K2 comes up. The same words go again (kept words, or a dropped response): K2 wasn't on screen
  // before they began, so it isn't theirs to press.
  const k2 = ticketCard(db, 'Export is slow')
  const again = await yes(db, [k1.id], k2)
  assert.match(again.refused, /before the card was on their screen/)
  assert.equal(card(db, k2.id).status, 'proposed')
  // And with K1 and a third card both waiting and seen, a yes picks neither.
  const k3 = ticketCard(db, 'Typo on Leads')
  const both = await yes(db, [k2.id, k3.id], k3)
  assert.match(both.refused, /Several cards are waiting/)
  assert.equal(db.tables.support_tickets.length, 1)
})

// ── Today's limits ──

test('breaks AtMostOneTurnOver (risk): messages let in together each pass the token check; holds OverByTheTurnsLetIn', async () => {
  await world(null)
  process.env.CURTIS_USER_TOKENS_PER_DAY = '1000'
  try {
    const who = OWNER_EMAIL
    // One token short of today's limit.
    await chargeUsage({ agent: 'curtis-dealer', who, tokens: 999, costUsd: 0 })
    const TURN = 600
    const checks = await Promise.all([1, 2, 3].map(() => checkBeforeTurn({ agent: 'curtis-dealer', who, turnsSoFar: 0, audience: 'contractor' })))
    assert.deepEqual(checks.map((c) => c.ok), [true, true, true], 'each peeked 999 < 1000')
    await Promise.all(checks.map(() => chargeUsage({ agent: 'curtis-dealer', who, tokens: TURN, costUsd: 0 })))
    const rows = globalThis.__cs.db.tables.rate_limits.filter((r) => r.hits >= 999)
    const used = Math.max(...rows.map((r) => r.hits))
    assert.equal(used, 999 + 3 * TURN, 'over the limit by three turns, not one')
    assert.ok(used <= 999 + checks.length * TURN)
    // Once it shows over, every later message is refused.
    const next = await checkBeforeTurn({ agent: 'curtis-dealer', who, turnsSoFar: 0, audience: 'contractor' })
    assert.equal(next.ok, false)
    assert.equal(next.limit, 'user_tokens')
  } finally {
    delete process.env.CURTIS_USER_TOKENS_PER_DAY
  }
})

test('holds: the message counts are exact under a burst (20 in five minutes: 21 at once lets 20 in)', async () => {
  await world(null)
  const checks = await Promise.all(Array.from({ length: 21 }, () => checkBeforeTurn({ agent: 'curtis-dealer', who: OWNER_EMAIL, turnsSoFar: 0, audience: 'contractor' })))
  assert.equal(checks.filter((c) => c.ok).length, 20)
  assert.equal(checks.find((c) => !c.ok).limit, 'user_rate')
})
