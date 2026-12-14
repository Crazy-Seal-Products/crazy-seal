// Crazy Curtis in the contractor portal (src/lib/agent/dealer, /api/portal/curtis): each role gets
// only the lookups its own pages have, a lookup sees only what the person's page shows (a sales rep's
// own customers and quotes, never another company's), a request to the Crazy Seal team only goes
// once the account presses the card's button (and never from the admin's confirm route), staff in
// View as are named on it, and his chats stay out of the Support page's older chat.
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { readFileSync } from 'node:fs'
import { request, setup } from '../helpers.mjs'

process.chdir(path.resolve(import.meta.dirname, '../..'))
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'publishable'
delete process.env.PORTAL_ADMIN_USERS

const { DEALER_TOOLS, HELD_REFUSAL, OPEN_WHILE_HELD_TOOLS, refuseWhileHeld } = await import('@/lib/agent/dealer/tools')
const { onboardingHold } = await import('@/lib/onboarding/hold')
const { contractorActor, CURTIS_DEALER } = await import('@/lib/agent/dealer/agent')
const { CURTIS_DEALER_PROMPT_VERSION } = await import('@/lib/agent/dealer/prompt')
const { searchPortalGuide, searchPortalNotes } = await import('@/lib/agent/dealer/guide')
const { chatToolsFor, decideAction, visibleTools } = await import('@/lib/agent/registry')
const { saveProposal } = await import('@/lib/agent/actions')
const { createSession } = await import('@/lib/pro/auth')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')
const { checkBeforeTurn, curtisStatus, forgetAgentSettings } = await import('@/lib/agent/limits')
const { curtisFor, NO_ACCOUNT } = await import('@/lib/agent/dealer/status')
const { POST: chat } = await import('@/app/api/portal/curtis/chat/route')
const { POST: confirmPortal } = await import('@/app/api/portal/curtis/actions/[id]/route')
const { POST: confirmAdmin } = await import('@/app/api/admin/curtis/actions/[id]/route')
const { GET: supportList } = await import('@/app/api/pro/support/route')
const { POST: oldAgentChat } = await import('@/app/api/pro/support/chat/route')
const { toView } = await import('@/lib/agent/actions')
const { signAttachment } = await import('@/lib/support/attachments')
const { PORTAL_MODULES, lessonKey } = await import('@/lib/portal/modules')
const { curtisUsage } = await import('@/lib/agent/usage')
const { POST: supportPost } = await import('@/app/api/pro/support/route')
const { POST: uploadLink } = await import('@/app/api/portal/curtis/uploads/route')
const { POST: transcribeRoute } = await import('@/app/api/portal/curtis/transcribe/route')

const US = '11111111-1111-4111-8111-111111111111'
const THEM = '22222222-2222-4222-8222-222222222222'
const OWNER = 'aaaaaaaa-0000-4000-8000-000000000001'
const REP = 'aaaaaaaa-0000-4000-8000-000000000002'
const OPS = 'aaaaaaaa-0000-4000-8000-000000000003'
const SOLO = 'aaaaaaaa-0000-4000-8000-000000000004'
const OTHER = 'aaaaaaaa-0000-4000-8000-000000000009'

const company = (id, name) => ({
  id, slug: name.toLowerCase().replace(/\W+/g, '-'), segment: 'rv', company: name, first_name: 'Chase', last_name: 'Stiver', email: `office@${id.slice(0, 4)}.test`,
  phone: null, is_listed: true, edited_fields: [], shopify_customer_ids: [], unlinked_customer_ids: [], created_at: '2024-01-01T00:00:00Z', updated_at: '2024-01-01T00:00:00Z',
})
const user = (id, email, name) => ({ id, email, display_name: name, business_name: null, phone: null, shopify_customer_id: null, password_hash: 'x', created_at: '2024-01-01' })
const customer = (id, contractor, name, owner) => ({ id, contractor_id: contractor, name, type: 'RV owner', contact_name: null, email: null, phone: null, city: 'Tampa', state: 'FL', zip: null, notes: null, assigned_to: owner, created_by: owner, lead_id: null, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' })
const quote = (id, contractor, number, by) => ({
  id, number, token: `t-${id}`, audience: 'contractor', source: 'portal', contractor_id: contractor, project_id: null, created_by_pro_user: by, name: `Buyer ${number}`, email: 'b@example.com',
  inputs: {}, revision: 1, lines: [], subtotal_full: 100, discount_pct: 0, discount_total: 0, shipping: 'free', total: 1234.5, priced_at: '2026-12-10T00:00:00Z', expires_at: '2099-01-01T00:00:00Z', status: 'open', created_at: '2026-12-10T00:00:00Z',
})

async function world(as = OWNER, extra = {}) {
  resetLocalRateLimits()
  forgetAgentSettings()
  const db = setup({
    tables: {
      pro_users: [user(OWNER, 'chase@roadside.test', 'Chase Stiver'), user(REP, 'riley@roadside.test', 'Riley Rep'), user(OPS, 'olive@roadside.test', 'Olive Ops'), user(SOLO, 'solo@example.test', 'Sam Solo'), user(OTHER, 'gulf@gulf.test', 'Gus Gulf')],
      pro_sessions: [],
      pro_magic_links: [],
      contractors: [company(US, 'Roadside RV Repair'), company(THEM, 'Gulf Coast Roofing')],
      contractor_members: [
        { pro_user_id: OWNER, contractor_id: US, role: 'owner', status: 'active', created_at: '2024-01-01' },
        { pro_user_id: REP, contractor_id: US, role: 'sales_rep', status: 'active', created_at: '2024-01-02' },
        { pro_user_id: OPS, contractor_id: US, role: 'operations', status: 'active', created_at: '2024-01-03' },
        // Turned off by their company: the personal portal, nothing of the company's.
        { pro_user_id: SOLO, contractor_id: US, role: 'sales_rep', status: 'disabled', created_at: '2024-01-04' },
        { pro_user_id: OTHER, contractor_id: THEM, role: 'owner', status: 'active', created_at: '2024-01-01' },
      ],
      contractor_customers: [customer('c-rep', US, 'Riley’s RV customer', REP), customer('c-owner', US, 'Owner’s fleet customer', OWNER), customer('c-them', THEM, 'Gulf’s customer', OTHER)],
      contractor_projects: [],
      contractor_activity: [],
      quotes: [quote('q-rep', US, 'Q-2001', REP), quote('q-owner', US, 'Q-2002', OWNER), quote('q-them', THEM, 'Q-3001', OTHER)],
      ai_conversations: [],
      ai_messages: [],
      agent_actions: [],
      agent_audit: [],
      agent_settings: [],
      support_tickets: [],
      support_messages: [],
      support_reviewers: [{ staff_email: 'support@crazyseal.com' }],
      rate_limits: [],
      staff: [],
      admin_role_permissions: [],
      admin_access_log: [],
      ...extra,
    },
  })
  globalThis.__cs.cookies.set('cs_pro_session', await createSession(as))
  return db
}

const ctx = { agent: 'curtis-dealer', conversationId: null, page: { path: '/portal/', label: 'Dashboard' }, attachments: [], turns: [], browser: { userAgent: '', viewport: '', timeZone: '' }, limits: {}, logDecision: () => {} }
const tool = (name) => DEALER_TOOLS.find((t) => t.name === name)
const names = async () => visibleTools(DEALER_TOOLS, await contractorActor(), null).map((t) => t.name).sort()

test('each role gets only the lookups its own portal pages have', async () => {
  await world(OWNER)
  assert.deepEqual(await names(), ['get_support_request', 'my_account', 'my_customers', 'my_dashboard', 'my_inspections', 'my_jobs', 'my_orders', 'my_prices', 'my_projects', 'my_quotes', 'my_roofs', 'my_support_requests', 'my_team', 'my_training', 'my_warranties', 'open_support_request', 'portal_help', 'reply_to_support_request', 'search_knowledge'])
  await world(REP)
  const rep = await names()
  for (const n of ['my_orders', 'my_warranties', 'my_team']) assert.ok(!rep.includes(n), `a sales rep has no ${n}`)
  for (const n of ['my_quotes', 'my_customers', 'my_projects', 'my_prices', 'open_support_request']) assert.ok(rep.includes(n), `a sales rep has ${n}`)
  await world(OPS)
  const ops = await names()
  assert.ok(!ops.includes('my_quotes') && !ops.includes('my_team'), 'operations has no quotes or team')
  assert.ok(ops.includes('my_orders') && ops.includes('my_warranties'))
  // A company that turned the account off: their own orders, warranties and requests, nothing of the company's.
  await world(SOLO)
  const actor = await contractorActor()
  assert.equal(actor.viewer, null)
  assert.equal(actor.role, 'contractor:personal')
  assert.deepEqual(await names(), ['get_support_request', 'my_account', 'my_orders', 'my_support_requests', 'my_training', 'my_warranties', 'open_support_request', 'portal_help', 'reply_to_support_request', 'search_knowledge'])
})

test('a lookup sees what the page shows: a rep’s own customers and quotes, never another company’s', async () => {
  await world(REP)
  const rep = await contractorActor()
  const customers = JSON.parse(await tool('my_customers').run(rep, tool('my_customers').parse({}), ctx))
  assert.deepEqual(customers.showing.map((c) => c.name), ['Riley’s RV customer'])
  const quotes = JSON.parse(await tool('my_quotes').run(rep, tool('my_quotes').parse({}), ctx))
  assert.deepEqual(quotes.showing.map((q) => q.number), ['Q-2001'])
  assert.equal(quotes.showing[0].link, '/portal/quotes/q-rep/')
  assert.equal(quotes.showing[0].total, '$1,234.50')

  await world(OWNER)
  const owner = await contractorActor()
  const all = JSON.parse(await tool('my_customers').run(owner, tool('my_customers').parse({}), ctx))
  assert.deepEqual(all.showing.map((c) => c.name).sort(), ['Owner’s fleet customer', 'Riley’s RV customer'])
  assert.match(await tool('my_quotes').run(owner, tool('my_quotes').parse({ query: 'Q-3001' }), ctx), /No quotes match/, 'another company’s quote number finds nothing')
  const team = JSON.parse(await tool('my_team').run(owner, tool('my_team').parse({}), ctx))
  assert.ok(team.every((m) => !m.email.endsWith('@gulf.test')))
})

test('the portal guide answers from the portal’s own notes and says when the role can’t open a page', () => {
  const rep = searchPortalGuide('how do I invite someone to my team', { role: 'sales_rep' })
  assert.match(rep, /Team · \/portal\/team\/ · THIS PERSON’S ROLE CAN’T OPEN THIS PAGE/)
  const owner = searchPortalGuide('how do I invite someone to my team', { role: 'owner' })
  assert.doesNotMatch(owner.split('\n')[0], /CAN’T OPEN/)
  assert.match(searchPortalGuide('register a warranty', { role: 'operations' }), /Operate › Warranties/)
  // The page they're on counts first.
  const here = searchPortalNotes('what does this mean', { currentPath: '/portal/activity/' })
  assert.ok(here.length && here.every((n) => n.where === '/portal/activity/'))
  assert.match(searchPortalGuide('zzqx flibber', { role: 'owner' }), /has nothing on that/)
})

/** A card as the chat would have saved it, in the account's own Curtis chat. */
async function card(db, as, input, tool = 'open_support_request') {
  db.tables.ai_conversations.push({ id: 'c0ffee00-0000-4000-8000-000000000001', assistant: 'dealer', pro_user_id: as, prompt_version: CURTIS_DEALER_PROMPT_VERSION, title: 'Help' })
  const actor = await contractorActor()
  const proposal = await DEALER_TOOLS.find((t) => t.name === tool).propose(actor, input, { ...ctx, conversationId: 'c0ffee00-0000-4000-8000-000000000001' })
  const saved = await saveProposal({ agent: CURTIS_DEALER.id, conversationId: 'c0ffee00-0000-4000-8000-000000000001', actor, tool, risk: 'write', proposal, minutes: 30 })
  assert.equal(saved.ok, true)
  return saved.row.id
}
const decide = (route, id, body) => route(request(`/api/portal/curtis/actions/${id}/`, { method: 'POST', body }), { params: Promise.resolve({ id }) })

test('a request to the Crazy Seal team goes only when the account presses Send request', async () => {
  const db = await world(OWNER)
  const input = tool('open_support_request').parse({ subject: 'Order #1201 came with a dented pail', details: 'The 5 gallon pail of Crazy Seal is dented and leaking.' })
  const id = await card(db, OWNER, input)
  assert.equal(db.tables.support_tickets.length, 0, 'proposing sends nothing')

  // Not from the admin's confirm route, even by a staff member with the same email,
  assert.equal((await decide(confirmAdmin, id, { decision: 'confirm' })).status, 401)
  db.tables.staff.push({ id: 'staff-chase', auth_user_id: 'auth-chase', name: 'Chase', email: 'chase@roadside.test', role: 'developer', is_active: true })
  globalThis.__cs.staffUserId = 'auth-chase'
  assert.equal((await decide(confirmAdmin, id, { decision: 'confirm' })).status, 404)
  delete globalThis.__cs.staffUserId
  // and not by another account.
  globalThis.__cs.cookies.set('cs_pro_session', await createSession(REP))
  assert.equal((await decide(confirmPortal, id, { decision: 'confirm' })).status, 404)
  assert.equal(db.tables.support_tickets.length, 0)

  globalThis.__cs.cookies.set('cs_pro_session', await createSession(OWNER))
  const res = await decide(confirmPortal, id, { decision: 'confirm', edits: { urgency: 'high', kind: 'dealer_support' } })
  assert.equal(res.status, 200)
  const [ticket] = db.tables.support_tickets
  assert.equal(ticket.kind, 'dealer_support')
  assert.equal(ticket.priority, 'high')
  assert.equal(ticket.pro_user_id, OWNER)
  assert.equal(ticket.subject, 'Order #1201 came with a dented pail')
  const [message] = db.tables.support_messages
  assert.match(message.body, /dented and leaking/)
  assert.match(message.body, /Sent with Crazy Curtis from the contractor portal/)
  assert.match(message.body, /Company: Roadside RV Repair · Owner/)
  assert.equal(db.tables.agent_actions[0].status, 'done')
  // The card's outcome is in the chat for the next turn.
  assert.ok(db.tables.ai_messages.some((m) => /confirmed “Send this to the Crazy Seal team\?”/.test(m.content)))
  // Pressing it again does nothing more.
  assert.equal((await decide(confirmPortal, id, { decision: 'confirm' })).status, 409)
  assert.equal(db.tables.support_tickets.length, 1)
})

test('staff in View as are named on a request, and a reply only goes on the account’s own request', async () => {
  const db = await world(OWNER, {
    support_tickets: [
      { id: 'dddddddd-0000-4000-8000-000000000001', number: 51, kind: 'dealer_support', status: 'waiting', subject: 'Ours', pro_user_id: OWNER, pro_unread: true, created_at: '2026-12-01', updated_at: '2026-12-02' },
      { id: 'dddddddd-0000-4000-8000-000000000002', number: 52, kind: 'dealer_support', status: 'new', subject: 'Theirs', pro_user_id: OTHER, pro_unread: false, created_at: '2026-12-01', updated_at: '2026-12-02' },
    ],
  })
  const actor = { ...(await contractorActor()), viewAs: { adminEmail: 'jordan@crazyseal.com', adminName: 'Jordan' } }
  const send = tool('open_support_request')
  const done = await send.execute(actor, send.parse({ subject: 'Price check', details: 'Can they get the tote price?' }), { agent: 'curtis-dealer', conversationId: null })
  assert.equal(done.ok, true)
  assert.match(db.tables.support_messages.at(-1).body, /Filed by Crazy Seal staff \(Jordan, jordan@crazyseal\.com\) while using this account with View as/)

  const reply = tool('reply_to_support_request')
  assert.match(await reply.scope(actor, { number: 52, reply: 'hi' }), /isn’t one of theirs/)
  assert.equal(await reply.scope(actor, { number: 51, reply: 'hi' }), true)
  const list = JSON.parse(await tool('my_support_requests').run(actor, {}, ctx))
  assert.ok(list.some((t) => t.number === 51 && t.new_reply === true), 'their own, with the unread reply')
  assert.ok(list.every((t) => t.number !== 52), 'never another account’s request')
  assert.match(await tool('get_support_request').run(actor, { number: 52 }, ctx), /isn’t one of theirs/)
})

test('switched off for the portal, the chat says why once, and once that their message goes to the Crazy Seal team', async () => {
  await world(OWNER)
  process.env.CURTIS_PORTAL = 'off'
  try {
    const res = await chat(request('/api/portal/curtis/chat/', { method: 'POST', body: { message: 'Where is my order?' } }))
    assert.equal(res.status, 503)
    const body = await res.json()
    assert.equal(body.fallback, true)
    // Only why: the chat's note adds, once, where their message goes (it used to say it twice).
    assert.equal(body.error, 'Crazy Curtis is switched off for now.')
    assert.equal((await curtisFor((await contractorActor()).account)).status.message, 'Crazy Curtis is switched off for now.')
  } finally {
    delete process.env.CURTIS_PORTAL
  }
  // Every other way into the note says only why too: a base view's chat, no AI, and today's limits.
  assert.equal(NO_ACCOUNT, 'This portal has no account yet, so Curtis can’t keep a chat.')
  const KEYS = ['OPENAI_API_KEY', 'AI_GATEWAY_API_KEY', 'VERCEL_OIDC_TOKEN', 'VERCEL', 'AI_DEALER_MODEL']
  const kept = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]))
  try {
    for (const k of KEYS) delete process.env[k]
    forgetAgentSettings()
    assert.deepEqual(await curtisStatus('contractor'), { available: false, reason: 'not_configured', message: 'Crazy Curtis can’t reach his AI right now.' })
    process.env.AI_GATEWAY_API_KEY = 'gw-key'
    globalThis.__cs.db.tables.agent_settings.push({ id: true, curtis_on: true, limits: { userMessagesPerDay: 1 } })
    forgetAgentSettings()
    assert.equal((await checkBeforeTurn({ agent: 'curtis-dealer', who: 'chase@roadside.test', turnsSoFar: 0, audience: 'contractor' })).ok, true)
    const day = await checkBeforeTurn({ agent: 'curtis-dealer', who: 'chase@roadside.test', turnsSoFar: 0, audience: 'contractor' })
    assert.deepEqual([day.limit, day.fallback, day.message], ['user_day', true, 'That’s all the messages I can take from you today.'])
    const staff = await checkBeforeTurn({ agent: 'curtis-staff', who: 'amber@crazyseal.com', turnsSoFar: 0 })
    assert.equal(staff.ok, true, 'staff keep their own counters and wording')
  } finally {
    for (const k of KEYS) {
      if (kept[k] === undefined) delete process.env[k]
      else process.env[k] = kept[k]
    }
    forgetAgentSettings()
  }
  // The note itself says it, once.
  const chatSource = readFileSync(path.resolve('src/components/contractor/curtis/CurtisChat.tsx'), 'utf8')
  assert.equal(chatSource.match(/goes straight to the Crazy Seal team\.<\/strong>/g)?.length, 1)
  for (const file of ['src/lib/agent/limits.ts', 'src/lib/agent/dealer/status.ts', 'src/app/api/portal/curtis/chat/route.ts']) {
    assert.doesNotMatch(readFileSync(path.resolve(file), 'utf8'), /Type (your message|what you need)[^'`]*Crazy Seal team/, file)
  }
  // A turn whose AI can't be reached (run.ts) sends them to the note too: only why.
  assert.match(readFileSync(path.resolve('src/lib/agent/run.ts'), 'utf8'), /notConfigured: 'I can’t reach my AI right now\.',/)
  globalThis.__cs.cookies.clear()
  assert.equal((await chat(request('/api/portal/curtis/chat/', { method: 'POST', body: { message: 'hi' } }))).status, 401)
})

// ─── held at Get started (src/lib/onboarding/hold.ts) ───

/** A new company: onboarding switched on, no step done, no Crazy Seal order. */
const NEW_COMPANY = { contractor_onboarding: [], contractor_onboarding_steps: [], shopify_orders: [], shopify_customers: [] }
const LIMITS = { toolCallsPerTurn: 6, toolTimeoutMs: 15_000, decisionTimeoutMs: 1_000, proposalMinutes: 30 }

/** A write that makes something real (as a quote or order tool would), wrapped as every tool in DEALER_TOOLS is. */
function realWrite(ran, scope) {
  const proposal = { title: 'Make this quote?', lines: [], confirmLabel: 'Make quote', action: 'Make a quote for Pat', input: {} }
  return refuseWhileHeld({
    name: 'make_quote',
    description: 'Makes a quote',
    family: 'lookup',
    risk: 'write',
    parameters: { type: 'object', properties: {} },
    parse: () => ({}),
    allowed: () => true,
    ...(scope ? { scope } : {}),
    propose: async () => (ran.push('propose'), proposal),
    execute: async () => (ran.push('execute'), { ok: true, message: 'Made' }),
  })
}

test('held at Get started, Curtis makes or changes nothing real; lookups, answers and requests to the Crazy Seal team still work', async () => {
  const db = await world(OWNER, NEW_COMPANY)
  const actor = await contractorActor()
  assert.equal(await onboardingHold(actor.viewer), true, 'a new company with no order: held at Get started')
  assert.match(HELD_REFUSAL, /^Finish Get started first: it takes about 10 minutes\. /)
  assert.match(HELD_REFUSAL, /\/portal\/get-started\//, 'and where to go')

  // Today his only writes are the two to the Crazy Seal team; any other write in his list is held.
  assert.deepEqual(DEALER_TOOLS.filter((t) => t.risk !== 'read').map((t) => t.name).sort(), [...OPEN_WHILE_HELD_TOOLS].sort())
  const ran = []
  const write = realWrite(ran)
  assert.equal(await write.scope(actor, {}), HELD_REFUSAL)
  assert.equal(refuseWhileHeld(tool('my_quotes')), tool('my_quotes'), 'a lookup is never wrapped')

  // Asked in chat: refused before any card is made, said plainly to the model.
  const audits = []
  const { chatTools } = chatToolsFor({ tools: [write], actor, ctx: { ...ctx, limits: LIMITS }, families: null, onProposal: () => assert.fail('no card'), onAudit: (e) => audits.push(e) })
  await assert.rejects(chatTools[0].run({}), (err) => err.message === HELD_REFUSAL)
  assert.deepEqual(ran, [], 'no card, nothing made')
  assert.equal(audits.at(-1).outcome, 'denied')

  // A card from before they were held (staff took Qualified away since): its button refuses too.
  const proposal = { title: 'Make this quote?', lines: [], confirmLabel: 'Make quote', action: 'Make a quote for Pat', input: {} }
  const saved = await saveProposal({ agent: CURTIS_DEALER.id, conversationId: null, actor, tool: 'make_quote', risk: 'write', proposal, minutes: 30 })
  const pressed = await decideAction({ tools: [write], actor, actionId: saved.row.id, decision: 'confirm', onAudit: () => {} })
  assert.deepEqual([pressed.ok, pressed.status, pressed.error], [false, 403, HELD_REFUSAL])
  assert.deepEqual(ran, [], 'nothing ran')
  assert.equal(db.tables.agent_actions.find((r) => r.id === saved.row.id).status, 'proposed', 'not claimed')

  // Lookups and answers still work.
  assert.deepEqual(JSON.parse(await tool('my_quotes').run(actor, tool('my_quotes').parse({}), ctx)).showing.map((q) => q.number).sort(), ['Q-2001', 'Q-2002'])
  assert.ok(searchPortalGuide('how do I register a warranty', { role: 'owner' }).length > 0)
  // A request to the Crazy Seal team still goes (someone stuck getting started needs one), and a reply on it.
  const id = await card(db, OWNER, tool('open_support_request').parse({ subject: 'Stuck on Get started', details: 'Place practice order does nothing.' }))
  assert.equal((await decide(confirmPortal, id, { decision: 'confirm' })).status, 200)
  assert.equal(db.tables.support_tickets.length, 1)
  assert.equal(await tool('reply_to_support_request').scope(actor, { number: db.tables.support_tickets[0].number, reply: 'Thanks' }), true)

  // Not held: a sales rep (they can't do every step), and an account on no team.
  globalThis.__cs.cookies.set('cs_pro_session', await createSession(REP))
  assert.equal(await write.scope(await contractorActor(), {}), true)
  globalThis.__cs.cookies.set('cs_pro_session', await createSession(SOLO))
  assert.equal(await write.scope(await contractorActor(), {}), true)

  // Get started finished (Qualified): the write is offered again, with its own check.
  globalThis.__cs.cookies.set('cs_pro_session', await createSession(OWNER))
  db.tables.contractor_onboarding.push({ contractor_id: US, qualified_at: '2026-12-14T00:00:00Z', qualified_by: 'onboarding' })
  const owner = await contractorActor()
  assert.equal(await onboardingHold(owner.viewer), false)
  assert.equal(await write.scope(owner, {}), true)
  assert.equal(await realWrite([], async () => 'Not your quote.').scope(owner, {}), 'Not your quote.', 'its own check still applies')
})

test('his chats carry on only in his panel: the Support page lists only its own agent’s chats', async () => {
  const db = await world(OWNER)
  db.tables.ai_conversations.push(
    { id: 'eeeeeeee-0000-4000-8000-000000000001', assistant: 'dealer', pro_user_id: OWNER, prompt_version: CURTIS_DEALER_PROMPT_VERSION, title: 'Curtis chat', message_count: 2, created_at: '2026-12-10', last_message_at: '2026-12-10' },
    { id: 'eeeeeeee-0000-4000-8000-000000000002', assistant: 'dealer', pro_user_id: OWNER, prompt_version: '2026-11-09.1', title: 'Support agent chat', message_count: 2, created_at: '2026-12-09', last_message_at: '2026-12-09' },
  )
  const list = await (await supportList()).json()
  assert.deepEqual(list.chats.map((c) => c.title), ['Support agent chat'])
  // And a Curtis chat id can't be carried on by another account.
  globalThis.__cs.cookies.set('cs_pro_session', await createSession(REP))
  const res = await chat(request('/api/portal/curtis/chat/', { method: 'POST', body: { message: 'hi', conversationId: 'eeeeeeee-0000-4000-8000-000000000001' } }))
  assert.equal(res.status, 404)
})

test('one helper in the portal: the older support agent takes no new messages', async () => {
  const db = await world(OWNER)
  db.tables.ai_conversations.push({ id: 'eeeeeeee-0000-4000-8000-000000000002', assistant: 'dealer', pro_user_id: OWNER, prompt_version: '2026-11-09.1', title: 'Support agent chat' })
  for (const body of [{ message: 'hi' }, { message: 'hi', conversationId: 'eeeeeeee-0000-4000-8000-000000000002' }]) {
    const res = await oldAgentChat(request('/api/pro/support/chat/', { method: 'POST', body }))
    assert.equal(res.status, 410)
    assert.match((await res.json()).error, /Crazy Curtis/)
  }
  assert.equal(db.tables.ai_messages.length, 0)
  assert.equal(db.tables.ai_conversations.length, 1)
})

test('a contractor’s card that was cut off points to Curtis’s list of their requests, not the admin’s My tickets', () => {
  const row = (agent) => ({ id: 'x', agent, tool: 'open_support_request', risk: 'write', input: {}, summary: { title: 'Send?', lines: [], confirmLabel: 'Send request' }, status: 'running', result: null, error: null, created_at: '2026-01-01T00:00:00Z', decided_at: '2026-01-01T00:00:00Z', expires_at: '2026-01-01T01:00:00Z' })
  assert.match(toView(row('curtis-dealer')).message, /Ask Curtis to show your requests/)
  assert.doesNotMatch(toView(row('curtis-dealer')).message, /My tickets/)
  assert.match(toView(row('curtis-staff')).message, /My tickets/)
})


// ─── Roofs, training, photos, replies read, the voice and photo routes, and usage (2026-12-14) ───

/** A photo uploaded under Curtis's box, signed for `email` (as /api/portal/curtis/uploads signs it). */
const photo = (email, name = 'leak.jpg') =>
  signAttachment({ key: `user-uploads/support/2026/12/${name}`, url: `https://media.test/${name}`, kind: 'screenshot', mime: 'image/jpeg', bytes: 1200, durationMs: null, source: 'file', pagePath: '/portal/', by: email, exp: Math.floor(Date.now() / 1000) + 3600 })

const roofTables = () => ({
  roof_facilities: [
    { id: 'f-rep', contractor_id: US, customer_id: null, name: 'Riley’s barn', assigned_to: REP, created_by: REP, created_at: '2026-01-01', updated_at: '2026-01-01' },
    { id: 'f-owner', contractor_id: US, customer_id: null, name: 'Owner’s warehouse', assigned_to: OWNER, created_by: OWNER, created_at: '2026-01-01', updated_at: '2026-01-01' },
    { id: 'f-them', contractor_id: THEM, customer_id: null, name: 'Gulf’s plant', assigned_to: OTHER, created_by: OTHER, created_at: '2026-01-01', updated_at: '2026-01-01' },
  ],
  roof_assets: [
    { id: 'r-rep', contractor_id: US, facility_id: 'f-rep', tag: 'B1', name: 'Barn roof', roof_type: 'Metal', area_sqft: 4000, condition_score: 45, next_inspection_on: '2020-01-01', assigned_to: REP, created_by: REP, created_at: '2026-01-01', updated_at: '2026-01-01' },
    { id: 'r-owner', contractor_id: US, facility_id: 'f-owner', tag: 'W1', name: 'Warehouse roof', roof_type: 'EPDM', area_sqft: 20000, condition_score: 85, next_inspection_on: '2099-01-01', assigned_to: OWNER, created_by: OWNER, created_at: '2026-01-01', updated_at: '2026-01-01' },
    { id: 'r-them', contractor_id: THEM, facility_id: 'f-them', tag: 'P1', name: 'Plant roof', condition_score: 20, assigned_to: OTHER, created_by: OTHER, created_at: '2026-01-01', updated_at: '2026-01-01' },
  ],
  roof_inspections: [{ id: 'i-1', contractor_id: US, roof_asset_id: 'r-rep', kind: 'Routine', inspected_on: '2026-11-01', condition_score: 45, summary: 'Rust at the seams', created_at: '2026-11-01', updated_at: '2026-11-01' }],
  roof_deficiencies: [
    { id: 'd-1', contractor_id: US, roof_asset_id: 'r-rep', title: 'Open seam', severity: 'high', status: 'open', est_cost: 900, created_at: '2026-11-01', updated_at: '2026-11-01' },
    { id: 'd-2', contractor_id: US, roof_asset_id: 'r-rep', title: 'Loose flashing', severity: 'critical', status: 'open', est_cost: 300, created_at: '2026-11-01', updated_at: '2026-11-01' },
    { id: 'd-3', contractor_id: THEM, roof_asset_id: 'r-them', title: 'Their leak', severity: 'critical', status: 'open', created_at: '2026-11-01', updated_at: '2026-11-01' },
  ],
  roof_estimates: [],
  roof_plans: [],
  roof_documents: [],
})

test('roofs and inspections: a rep sees their own roofs, overdue ones marked, the worst problems first, never another company’s', async () => {
  await world(REP, roofTables())
  const rep = await contractorActor()
  const roofs = JSON.parse(await tool('my_roofs').run(rep, tool('my_roofs').parse({}), ctx))
  assert.deepEqual(roofs.showing.map((r) => r.roof), ['Barn roof (B1)'])
  assert.equal(roofs.showing[0].condition, 'Poor (45)')
  assert.match(roofs.showing[0].next_inspection, /overdue/)
  assert.equal(roofs.showing[0].link, '/portal/roofs/r-rep/')
  const inspections = JSON.parse(await tool('my_inspections').run(rep, tool('my_inspections').parse({}), ctx))
  assert.deepEqual(inspections.open_problems.map((d) => d.problem), ['Loose flashing', 'Open seam'], 'worst first')
  assert.equal(inspections.latest_inspections[0].summary, 'Rust at the seams')
  assert.ok(JSON.stringify(inspections).indexOf('Their leak') < 0)

  await world(OWNER, roofTables())
  const owner = await contractorActor()
  const all = JSON.parse(await tool('my_roofs').run(owner, tool('my_roofs').parse({}), ctx))
  assert.deepEqual(all.showing.map((r) => r.roof).sort(), ['Barn roof (B1)', 'Warehouse roof (W1)'])
  assert.ok(!JSON.stringify(all).includes('Plant roof'))
})

test('training: what their browser marked done, and the next lesson', async () => {
  await world(OWNER, { accelerator_modules: [], accelerator_program: [] })
  const owner = await contractorActor()
  const first = PORTAL_MODULES[0]
  const done = [lessonKey(first.slug, first.lessons[0].id)]
  const out = JSON.parse(await tool('my_training').run(owner, {}, { ...ctx, portal: { training: done } }))
  const total = PORTAL_MODULES.reduce((n, m) => n + m.lessons.length, 0)
  assert.equal(out.finished, `1 of ${total} lessons on this device`)
  assert.equal(out.next_lesson.lesson, first.lessons.length > 1 ? first.lessons[1].title : PORTAL_MODULES[1].lessons[0].title)
  assert.match(out.modules[0].lessons[0], /^✓ /)
  // Nothing sent: nothing done yet.
  assert.match(JSON.parse(await tool('my_training').run(owner, {}, ctx)).finished, /^0 of /)
})

test('photos go with a request: only the account’s own uploads, on the card and on the request', async () => {
  const db = await world(OWNER, { support_attachments: [] })
  const mine = photo('chase@roadside.test')
  const theirs = photo('gulf@gulf.test', 'theirs.jpg')
  db.tables.ai_conversations.push({ id: 'c0ffee00-0000-4000-8000-000000000002', assistant: 'dealer', pro_user_id: OWNER, prompt_version: CURTIS_DEALER_PROMPT_VERSION, title: 'Leak' })
  const actor = await contractorActor()
  const send = tool('open_support_request')
  const proposal = await send.propose(actor, send.parse({ subject: 'Leak after coating', details: 'Water at the back corner.' }), { ...ctx, conversationId: 'c0ffee00-0000-4000-8000-000000000002', attachments: [mine, theirs] })
  assert.deepEqual(proposal.lines.at(-1), { label: 'With', value: '1 photo' })
  assert.deepEqual(proposal.input.attachments, [mine])
  const saved = await saveProposal({ agent: CURTIS_DEALER.id, conversationId: 'c0ffee00-0000-4000-8000-000000000002', actor, tool: 'open_support_request', risk: 'write', proposal, minutes: 30 })
  // Pressing Send with the box's photos then (one added, none taken out).
  const added = photo('chase@roadside.test', 'second.jpg')
  const res = await decide(confirmPortal, saved.row.id, { decision: 'confirm', edits: { attachments: [mine, added, theirs], removedAttachments: [] } })
  assert.equal(res.status, 200)
  const [ticket] = db.tables.support_tickets
  assert.deepEqual(db.tables.support_attachments.map((a) => [a.ticket_id, a.s3_key]).sort(), [[ticket.id, 'user-uploads/support/2026/12/leak.jpg'], [ticket.id, 'user-uploads/support/2026/12/second.jpg']])
  assert.match((await res.json()).message, /with 2 photos/)
})

test('the plain box (Curtis off) sends photos too, and only the account’s own', async () => {
  const db = await world(OWNER, { support_attachments: [] })
  const res = await supportPost(request('/api/pro/support/', { method: 'POST', body: { kind: 'dealer_support', body: 'Dented pail on order #1201', attachments: [photo('chase@roadside.test'), photo('gulf@gulf.test', 'theirs.jpg')] } }))
  assert.equal(res.status, 200)
  assert.deepEqual(db.tables.support_attachments.map((a) => a.s3_key), ['user-uploads/support/2026/12/leak.jpg'])
})

test('Curtis showing a reply marks it read, but not when staff look with View as', async () => {
  const unread = () => ({ id: 'dddddddd-0000-4000-8000-000000000003', number: 61, kind: 'dealer_support', status: 'waiting', subject: 'Tote price', pro_user_id: OWNER, pro_unread: true, created_at: '2026-12-01', updated_at: '2026-12-02', last_reply_at: '2026-12-02' })
  const db = await world(OWNER, { support_tickets: [unread()], support_messages: [{ ticket_id: 'dddddddd-0000-4000-8000-000000000003', author_type: 'staff', author_name: 'Dana', body: 'Totes are $100 a gallon.', internal: false, created_at: '2026-12-02' }] })
  const actor = await contractorActor()
  const staffLook = JSON.parse(await tool('get_support_request').run({ ...actor, viewAs: { adminEmail: 'jordan@crazyseal.com', adminName: 'Jordan' } }, { number: 61 }, ctx))
  assert.equal(staffLook.new_reply, true)
  assert.equal(db.tables.support_tickets[0].pro_unread, true, 'View as leaves it unread')
  const shown = JSON.parse(await tool('get_support_request').run(actor, { number: 61 }, ctx))
  assert.equal(shown.messages[0].text, 'Totes are $100 a gallon.')
  assert.equal(db.tables.support_tickets[0].pro_unread, false)
})

test('the photo and voice routes are for signed-in portal accounts, and take only photos and videos', async () => {
  await world(OWNER)
  const link = (body) => uploadLink(request('/api/portal/curtis/uploads/', { method: 'POST', body }))
  assert.equal((await link({ kind: 'document', bytes: 1000, mime: 'application/pdf' })).status, 400, 'no PDFs on a request')
  assert.equal((await link({ kind: 'screenshot', bytes: 1000, mime: 'image/svg+xml', fileName: 'x.svg' })).status, 415)
  globalThis.__cs.cookies.clear()
  assert.equal((await link({ kind: 'screenshot', bytes: 1000, mime: 'image/jpeg' })).status, 401)
  assert.equal((await transcribeRoute(request('/api/portal/curtis/transcribe/', { method: 'POST', headers: { 'content-type': 'audio/wav' } }))).status, 401)
})

test('the admin usage page counts contractors’ Curtis apart, by their account’s email', async () => {
  const db = await world(OWNER)
  const now = new Date().toISOString()
  db.tables.ai_conversations.push({ id: 'c0ffee00-0000-4000-8000-000000000003', assistant: 'dealer', pro_user_id: OWNER, prompt_version: CURTIS_DEALER_PROMPT_VERSION, last_message_at: now })
  db.tables.ai_messages.push(
    { conversation_id: 'c0ffee00-0000-4000-8000-000000000003', role: 'user', created_at: now, model: null },
    { conversation_id: 'c0ffee00-0000-4000-8000-000000000003', role: 'assistant', input_tokens: 900, output_tokens: 100, cost_usd: 0.01, created_at: now, model: 'gpt' },
  )
  db.tables.agent_audit.push({ agent: 'curtis-dealer', tool: 'my_orders', outcome: 'ok', ms: 120, actor_email: 'chase@roadside.test', created_at: now }, { agent: 'curtis-staff', tool: 'find_orders', outcome: 'ok', created_at: now })
  const usage = await curtisUsage('contractor')
  assert.deepEqual(usage.today.map((p) => [p.email, p.messages, p.tokens]), [['chase@roadside.test', 1, 1000]])
  assert.deepEqual(usage.tools.map((t) => t.tool), ['my_orders'])
})
