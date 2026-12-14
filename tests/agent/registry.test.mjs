// The agent tool registry (src/lib/agent/registry.ts) and Crazy Curtis's staff tools: who sees which
// tool, the checks again at call and at confirm time, the per-message cap and time limit, writes that
// only ever propose, the policy check, and the audit row for each.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, json } from '../helpers.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'publishable'
process.env.SUPABASE_SECRET_KEY ||= 'test-secret-key'
for (const k of ['GEMINI_API_KEY', 'OPENAI_API_KEY', 'AI_GATEWAY_API_KEY', 'VERCEL', 'VERCEL_OIDC_TOKEN']) delete process.env[k]

const { visibleTools, chatToolsFor, decideAction } = await import('@/lib/agent/registry')
const { STAFF_TOOLS } = await import('@/lib/agent/staff/tools')
const { DEFAULT_LIMITS } = await import('@/lib/agent/limits')
const { sectionsForRole } = await import('@/lib/portal/admin/permissions')
const { signAttachment } = await import('@/lib/support/attachments')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')

const names = (tools) => tools.map((t) => t.name).sort()

async function actor(role, email = `${role}@crazyseal.com`) {
  return { kind: 'staff', email, name: role === 'sales_rep' ? 'Amber Zep' : 'Sam', role, sections: await sectionsForRole(role), viewAs: null }
}

function world(tables = {}) {
  resetLocalRateLimits()
  clearAdminCache()
  const db = setup({
    tables: { staff: [], admin_role_permissions: [], support_tickets: [], support_messages: [], support_attachments: [], support_reviewers: [], agent_actions: [], agent_audit: [], ...tables },
    functions: { ai_search_knowledge: () => [] },
  })
  let n = 100
  db.hooks.before.push(({ table, op, query }) => {
    if (op !== 'insert') return
    const now = new Date().toISOString()
    if (table === 'support_tickets') query.payload = query.payload.map((r) => ({ id: crypto.randomUUID(), number: ++n, status: 'new', pro_unread: false, staff_unread: false, updated_at: now, resolved_at: null, last_reply_at: null, assignee_email: null, ...r }))
    if (table === 'agent_actions') query.payload = query.payload.map((r) => ({ id: crypto.randomUUID(), result: null, error: null, decided_at: null, ...r }))
    if (table === 'support_messages') query.payload = query.payload.map((r) => ({ id: crypto.randomUUID(), internal: false, ...r }))
  })
  return db
}

function ctx(over = {}) {
  return {
    agent: 'curtis-staff',
    conversationId: null,
    page: { path: '/portal/admin/quotes/', label: 'Sales › Quotes' },
    attachments: [],
    turns: [{ role: 'user', content: 'The Send button on quotes does nothing. Please file a bug.' }],
    browser: { userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/140.0 Safari/537.36', viewport: '1280×800', timeZone: 'America/Chicago' },
    limits: { ...DEFAULT_LIMITS },
    logDecision: () => {},
    ...over,
  }
}

function build(a, c = ctx(), tools = STAFF_TOOLS) {
  const audits = []
  const cards = []
  const built = chatToolsFor({ tools, actor: a, ctx: c, families: null, onProposal: (card) => cards.push(card), onAudit: (e) => audits.push(e) })
  const call = (name, input) => built.chatTools.find((t) => t.name === name).run(input)
  return { ...built, call, audits, cards }
}

test('each role gets only the tools its sections allow; developers get all', async () => {
  world()
  const rep = names(visibleTools(STAFF_TOOLS, await actor('sales_rep'), null))
  // Reps have Contractors and Warranties since main 899ad77 (2026-12-10), so their lookups and the warranty resend come with them.
  assert.deepEqual(rep, ['backoffice_help', 'comment_on_ticket', 'file_ticket', 'find_contractors', 'find_customers', 'find_leads', 'find_orders', 'find_quotes', 'find_warranties', 'get_order', 'get_ticket', 'my_tickets', 'resend_quote_link', 'resend_warranty_email', 'search_knowledge', 'set_ticket_urgency'])
  const staff = names(visibleTools(STAFF_TOOLS, await actor('staff'), null))
  assert.ok(staff.includes('find_warranties') && staff.includes('resend_warranty_email') && staff.includes('find_contractors'))
  assert.ok(!staff.includes('find_tickets') && !staff.includes('set_ticket_status'), 'the Support inbox tools stay with developers')
  assert.deepEqual(names(visibleTools(STAFF_TOOLS, await actor('developer'), null)), names(STAFF_TOOLS))
  // The decisions layer's families narrow what the model is given.
  assert.deepEqual(names(visibleTools(STAFF_TOOLS, await actor('developer'), ['help'])), ['backoffice_help', 'search_knowledge'])
})

test('the server checks again at call time, whatever the model was given', async () => {
  world()
  const a = await actor('staff')
  const t = build(a)
  a.sections = a.sections.filter((s) => s !== 'warranties') // the role changed mid-chat
  await assert.rejects(t.call('find_warranties', { query: 'dana' }), /role can’t use this/)
  assert.deepEqual([t.audits[0].tool, t.audits[0].outcome], ['find_warranties', 'denied'])
  await assert.rejects(t.call('get_order', { order: 'abc' }), /order number/)
  assert.equal(t.audits[1].outcome, 'invalid')
})

test('a read runs and is audited; the cap and the time limit hold', async () => {
  world()
  const a = await actor('developer')
  const t = build(a, ctx({ limits: { ...DEFAULT_LIMITS, toolCallsPerTurn: 2, toolTimeoutMs: 40 } }))
  assert.match(await t.call('backoffice_help', { question: 'how do I resend a quote link' }), /Quotes/)
  assert.equal(t.audits[0].outcome, 'ok')
  const slow = { ...STAFF_TOOLS[0], name: 'slow', run: () => new Promise(() => {}) }
  const t2 = build(a, ctx({ limits: { ...DEFAULT_LIMITS, toolTimeoutMs: 30 } }), [slow])
  await assert.rejects(t2.call('slow', { question: 'x' }), /took too long/)
  assert.equal(t2.audits[0].outcome, 'timeout')
  assert.match(await t.call('backoffice_help', { question: 'orders' }), /Orders/)
  assert.match(await t.call('backoffice_help', { question: 'leads' }), /^Limit reached/)
  assert.equal(t.audits.at(-1).outcome, 'capped')
})

test('the guide tells the model when the person’s role can’t open a page', async () => {
  world()
  const t = build(await actor('sales_rep'))
  assert.match(await t.call('backoffice_help', { question: 'how do I add staff and change roles' }), /Users & roles.*CAN’T OPEN/)
})

test('a write never runs from the model: it proposes a card, audited, and nothing is filed', async () => {
  const db = world()
  const a = await actor('sales_rep', 'amber@crazyseal.com')
  const shot = signAttachment({ key: 'user-uploads/support/2026/12/a.png', url: 'https://media.crazyseal.com/user-uploads/support/2026/12/a.png', kind: 'screenshot', mime: 'image/png', bytes: 100, durationMs: null, source: 'page', pagePath: '/portal/admin/quotes/', by: 'amber@crazyseal.com', exp: Math.floor(Date.now() / 1000) + 3600 })
  const someoneElses = signAttachment({ key: 'user-uploads/support/2026/12/b.png', url: 'https://media.crazyseal.com/x', kind: 'screenshot', mime: 'image/png', bytes: 100, durationMs: null, source: 'page', pagePath: null, by: 'mike@crazyseal.com', exp: Math.floor(Date.now() / 1000) + 3600 })
  const t = build(a, ctx({ attachments: [shot, someoneElses] }))
  const said = await t.call('file_ticket', { title: 'Send on a quote does nothing', details: 'I press Send and no email goes out.', kind: 'bug', urgency: 'urgent', page: { path: '/evil', label: 'x' } })
  assert.match(said, /NOT happened yet/)
  assert.equal(db.tables.support_tickets.length, 0, 'nothing filed yet')
  assert.equal(db.tables.agent_actions.length, 1)
  const row = db.tables.agent_actions[0]
  assert.equal(row.status, 'proposed')
  assert.equal(row.actor_email, 'amber@crazyseal.com')
  assert.deepEqual(row.input.page, { path: '/portal/admin/quotes/', label: 'Sales › Quotes' }, 'the page comes from the server, not the model')
  assert.deepEqual(row.input.attachments, [shot], 'only the person’s own uploads')
  assert.deepEqual([row.input.kind, row.input.urgency], ['bug', 'urgent'], 'decisions down: the model’s suggestion stands, for the person to check')
  assert.equal(t.cards[0].fields.find((f) => f.name === 'kind').help, 'Not sure about this one. Pick the right type.')
  assert.deepEqual([t.audits[0].tool, t.audits[0].outcome, t.audits[0].actionId], ['file_ticket', 'proposed', row.id])
})

test('confirming runs it once, for its owner only; edits only touch the card’s fields', async () => {
  const db = world()
  const a = await actor('sales_rep', 'amber@crazyseal.com')
  const t = build(a)
  await t.call('file_ticket', { title: 'Send on a quote does nothing', details: 'No email goes out.' })
  const id = db.tables.agent_actions[0].id
  const audits = []
  const onAudit = (e) => audits.push(e)

  const other = await decideAction({ tools: STAFF_TOOLS, actor: await actor('sales_rep', 'mike@crazyseal.com'), actionId: id, decision: 'confirm', onAudit })
  assert.deepEqual([other.ok, other.status], [false, 404], 'someone else can’t confirm it')

  const ok = await decideAction({ tools: STAFF_TOOLS, actor: a, actionId: id, decision: 'confirm', edits: { kind: 'feature_request', urgency: 'wishlist', title: 'Changed by the browser' }, onAudit })
  assert.equal(ok.ok, true, ok.error)
  assert.match(ok.message, /^Filed ticket #\d+ \(Feature request, Wishlist\)/)
  const ticket = db.tables.support_tickets[0]
  assert.equal(ticket.kind, 'feature_request')
  assert.equal(ticket.priority, 'low')
  assert.match(ticket.subject, /Send on a quote does nothing/, 'the title isn’t editable on the card')
  assert.equal(ticket.meta.via, 'curtis')
  assert.equal(ticket.meta.classified.changed, true, 'what the person changed is kept, for tuning the classifier')
  assert.equal(db.tables.agent_actions[0].status, 'done')
  assert.equal(audits.at(-1).outcome, 'confirmed')

  const again = await decideAction({ tools: STAFF_TOOLS, actor: a, actionId: id, decision: 'confirm', onAudit })
  assert.deepEqual([again.ok, again.status], [false, 409])
  assert.equal(db.tables.support_tickets.length, 1, 'a second Confirm files nothing')
})

test('Confirm adds the pictures sent with it to the ones saved with the card; an empty tray drops none', async () => {
  const db = world()
  const a = await actor('sales_rep', 'amber@crazyseal.com')
  const exp = Math.floor(Date.now() / 1000) + 3600
  const shot = signAttachment({ key: 'user-uploads/support/2026/12/s.png', url: 'https://media.crazyseal.com/user-uploads/support/2026/12/s.png', kind: 'screenshot', mime: 'image/png', bytes: 100, durationMs: null, source: 'page', pagePath: '/portal/admin/quotes/', by: 'amber@crazyseal.com', exp })
  const video = signAttachment({ key: 'user-uploads/support/2026/12/v.mp4', url: 'https://media.crazyseal.com/user-uploads/support/2026/12/v.mp4', kind: 'video', mime: 'video/mp4', bytes: 5000, durationMs: 9000, source: 'screen', pagePath: '/portal/admin/quotes/', by: 'amber@crazyseal.com', exp })
  const onAudit = () => {}

  // The page was reloaded after the card appeared: the tray is empty, the card still says "Attached: screenshot".
  await build(a, ctx({ attachments: [shot] })).call('file_ticket', { title: 'Send does nothing', details: 'No email goes out.' })
  const first = await decideAction({ tools: STAFF_TOOLS, actor: a, actionId: db.tables.agent_actions[0].id, decision: 'confirm', edits: { attachments: [] }, onAudit })
  assert.equal(first.ok, true, first.error)
  assert.deepEqual(db.tables.support_attachments.map((r) => r.s3_key), ['user-uploads/support/2026/12/s.png'], 'the screenshot saved with the card is filed')

  // A video finished after the card appeared: it joins the screenshot (sent again by the tray, once).
  const shot2 = signAttachment({ key: 'user-uploads/support/2026/12/s2.png', url: 'https://media.crazyseal.com/user-uploads/support/2026/12/s2.png', kind: 'screenshot', mime: 'image/png', bytes: 100, durationMs: null, source: 'page', pagePath: '/portal/admin/quotes/', by: 'amber@crazyseal.com', exp })
  await build(a, ctx({ attachments: [shot2] })).call('file_ticket', { title: 'Send still does nothing', details: 'Same again.' })
  const second = await decideAction({ tools: STAFF_TOOLS, actor: a, actionId: db.tables.agent_actions[1].id, decision: 'confirm', edits: { attachments: [shot2, video] }, onAudit })
  assert.equal(second.ok, true, second.error)
  const filed = db.tables.support_attachments.filter((r) => r.ticket_id === db.tables.support_tickets[1].id).map((r) => r.s3_key).sort()
  assert.deepEqual(filed, ['user-uploads/support/2026/12/s2.png', 'user-uploads/support/2026/12/v.mp4'])

  // The wrong picture: she took it out of the tray after the card appeared and snapped another.
  const wrong = signAttachment({ key: 'user-uploads/support/2026/12/wrong.png', url: 'https://media.crazyseal.com/user-uploads/support/2026/12/wrong.png', kind: 'screenshot', mime: 'image/png', bytes: 100, durationMs: null, source: 'page', pagePath: '/portal/admin/quotes/', by: 'amber@crazyseal.com', exp })
  const right = signAttachment({ key: 'user-uploads/support/2026/12/right.png', url: 'https://media.crazyseal.com/user-uploads/support/2026/12/right.png', kind: 'screenshot', mime: 'image/png', bytes: 100, durationMs: null, source: 'page', pagePath: '/portal/admin/quotes/', by: 'amber@crazyseal.com', exp })
  await build(a, ctx({ attachments: [wrong] })).call('file_ticket', { title: 'Totals look off', details: 'See the picture.' })
  const third = await decideAction({ tools: STAFF_TOOLS, actor: a, actionId: db.tables.agent_actions[2].id, decision: 'confirm', edits: { attachments: [right], removedAttachments: [wrong] }, onAudit })
  assert.equal(third.ok, true, third.error)
  assert.deepEqual(db.tables.support_attachments.filter((r) => r.ticket_id === db.tables.support_tickets[2].id).map((r) => r.s3_key), ['user-uploads/support/2026/12/right.png'], 'the picture she removed is left off')
})

test('the tray’s own pictures come first, so the cap of 6 never drops one the person can see', () => {
  const tool = STAFF_TOOLS.find((t) => t.name === 'file_ticket')
  const tray = ['n1', 'n2', 'n3', 'n4', 'n5', 'n6']
  const merged = tool.mergeEdits({ attachments: ['old'], title: 'x' }, { attachments: tray, removedAttachments: [] })
  assert.deepEqual(merged.attachments, tray)
  assert.equal('removedAttachments' in merged, false, 'only used to merge')
  assert.equal(merged.title, 'x')
})

test('a card cut off while running shows as failed, saying it may or may not have happened', async () => {
  const { toView } = await import('@/lib/agent/actions')
  const row = { id: 'x', agent: 'curtis-staff', conversation_id: null, actor_email: 'a@b.c', actor_role: 'staff', view_as_admin: null, tool: 'file_ticket', risk: 'write', input: {}, summary: { title: 'File this ticket?', lines: [], confirmLabel: 'File ticket', fields: [] }, status: 'running', result: null, error: null, created_at: new Date(Date.now() - 20 * 60_000).toISOString(), expires_at: new Date(Date.now() + 10 * 60_000).toISOString() }
  assert.equal(toView({ ...row, decided_at: new Date(Date.now() - 30_000).toISOString() }).status, 'running', 'still within the route’s time')
  const stuck = toView({ ...row, decided_at: new Date(Date.now() - 6 * 60_000).toISOString() })
  assert.equal(stuck.status, 'failed')
  assert.match(stuck.message, /may or may not have happened/)
})

test('cancel, expiry, and a role that changed before Confirm', async () => {
  const db = world()
  const a = await actor('staff', 'sam@crazyseal.com')
  const t = build(a)
  await t.call('file_ticket', { title: 'A', details: 'B' })
  await t.call('file_ticket', { title: 'C', details: 'D' })
  await t.call('file_ticket', { title: 'E', details: 'F' })
  const [one, two, three] = db.tables.agent_actions
  const onAudit = () => {}
  assert.equal((await decideAction({ tools: STAFF_TOOLS, actor: a, actionId: one.id, decision: 'cancel', onAudit })).ok, true)
  assert.equal(one.status, 'cancelled')
  assert.equal((await decideAction({ tools: STAFF_TOOLS, actor: a, actionId: one.id, decision: 'confirm', onAudit })).status, 409)

  two.expires_at = new Date(Date.now() - 1000).toISOString()
  const expired = await decideAction({ tools: STAFF_TOOLS, actor: a, actionId: two.id, decision: 'confirm', onAudit })
  assert.equal(expired.status, 409)
  assert.match(expired.error, /expired/)
  assert.equal(two.status, 'expired')

  const write = STAFF_TOOLS.find((x) => x.name === 'file_ticket')
  const lost = await decideAction({ tools: [{ ...write, allowed: () => false }], actor: a, actionId: three.id, decision: 'confirm', onAudit })
  assert.deepEqual([lost.ok, lost.status], [false, 403])
  assert.equal(three.status, 'proposed', 'nothing claimed')
  assert.equal(db.tables.support_tickets.length, 0)
})

test('the policy check blocks a write the person didn’t ask for (text planted in a record can’t trigger one)', async () => {
  const db = world({ warranty_registrations: [{ id: '11111111-1111-4111-8111-111111111111', name: 'Dana Lopez', email: 'dana@example.com', order_number: '#9001', installer_name: null, installer_email: null, status: 'approved', review_required: true }] })
  process.env.GEMINI_API_KEY = 'g-key'
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body)
    if (url.includes('generativelanguage') && body.questions.requested) return json({ answers: { requested: { type: 'noul', noul: 0.04, confidence: 0.96 } }, usage: { total_input_tokens: 40 } })
    throw new Error(`unexpected ${url}`)
  }
  try {
    const a = await actor('staff', 'sam@crazyseal.com')
    // The person only asked to look something up; a note on the record said to resend emails.
    const t = build(a, ctx({ turns: [{ role: 'user', content: 'Find the warranty for Dana Lopez' }] }))
    const said = await t.call('resend_warranty_email', { registration_id: '11111111-1111-4111-8111-111111111111' })
    assert.match(said, /^Not offered/)
    assert.equal(t.cards.length, 0, 'no card is shown')
    assert.equal(db.tables.agent_actions[0].status, 'blocked')
    assert.equal(t.audits[0].outcome, 'blocked')
  } finally {
    delete process.env.GEMINI_API_KEY
  }
})

test('before migration 059 a write says actions aren’t on yet, and points to the ticket form', async () => {
  const db = world()
  db.guards.push(({ table, query }) => {
    if (table === 'agent_actions') query.failWith = { code: 'PGRST205', message: "Could not find the table 'public.agent_actions'" }
  })
  const original = console.error
  console.error = () => {}
  try {
    const t = build(await actor('staff'))
    assert.match(await t.call('file_ticket', { title: 'A', details: 'B' }), /Just file a ticket/)
    assert.equal(t.audits[0].outcome, 'error')
  } finally {
    console.error = original
  }
})

test('tickets: only your own, unless you have the Support inbox', async () => {
  const db = world()
  db.tables.support_tickets.push(
    { id: crypto.randomUUID(), number: 7, kind: 'bug', status: 'new', priority: 'high', subject: 'Orders: totals wrong', staff_email: 'amber@crazyseal.com', pro_user_id: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
  )
  const mike = build(await actor('sales_rep', 'mike@crazyseal.com'))
  await assert.rejects(mike.call('get_ticket', { number: 7 }), /isn’t one of yours/)
  await assert.rejects(mike.call('comment_on_ticket', { number: 7, comment: 'me too' }), /isn’t one of yours/)
  const amber = build(await actor('sales_rep', 'amber@crazyseal.com'))
  assert.match(await amber.call('get_ticket', { number: 7 }), /"status":"New"/)
  const dev = build(await actor('developer', 'eric@companyengineers.com'))
  assert.match(await dev.call('get_ticket', { number: 7 }), /totals wrong/)
  await assert.rejects(dev.call('comment_on_ticket', { number: 7, comment: 'x' }), /Reply to it from the Support inbox/, 'developers reply from the inbox')
})
