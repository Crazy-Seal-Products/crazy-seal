// Curtis Live end to end, with the model and the decisions layer mocked at fetch: the quote he
// builds on the work board (nothing saved), the writes that happen at once (a log, a new lead) only
// when the person asked for them, and the send that still waits for their yes.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, json, request } from '../helpers.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'publishable'
process.env.SUPABASE_SECRET_KEY ||= 'test-secret-key'
for (const k of ['OPENAI_API_KEY', 'VERCEL', 'VERCEL_OIDC_TOKEN', 'AI_LIVE_MODEL', 'AI_STAFF_MODEL', 'CURTIS', 'AI_DECISIONS_MODEL']) delete process.env[k]
process.env.AI_GATEWAY_API_KEY = 'gw-key'
process.env.GEMINI_API_KEY = 'g-key'

const { POST: live, GET: reopen } = await import('@/app/api/admin/curtis/live/route')
const { POST: act } = await import('@/app/api/admin/curtis/actions/[id]/route')
const { forgetAgentSettings, usageToday } = await import('@/lib/agent/limits')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')
const { applyChanges, draftMissing, toAdminQuoteInput } = await import('@/lib/agent/live/quote')
const { cleanWork, describeWork, emptyDraft } = await import('@/lib/agent/live/work')
const { isLiveChat, LIVE_PROMPT_VERSION } = await import('@/lib/agent/live/config')
const { isCurtisChat } = await import('@/lib/agent/staff/prompt')

function sse(events) {
  const body = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('')
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}
function modelTurn({ text = '', call = null, id }) {
  const output = call
    ? [{ type: 'function_call', id: `fc_${id}`, call_id: `call_${id}`, name: call.name, arguments: JSON.stringify(call.input), status: 'completed' }]
    : [{ type: 'message', id: `msg_${id}`, role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] }]
  return sse([
    ...(text ? [{ type: 'response.output_text.delta', delta: text, item_id: `msg_${id}`, output_index: 0, content_index: 0, sequence_number: 1 }] : []),
    { type: 'response.completed', sequence_number: 2, response: { id: `resp_${id}`, object: 'response', model: 'gpt-6.1-terra', status: 'completed', output, usage: { input_tokens: 900, input_tokens_details: { cached_tokens: 0 }, output_tokens: 40, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 940 } } },
  ])
}

/** The decisions layer: the policy check says yes (asked: 0.97) unless told otherwise; down: it fails. */
function decisions(body, { asked = 0.97, down = false } = {}) {
  if (down) return new Response('unavailable', { status: 503 })
  const q = body.questions
  if (q.requested) return json({ answers: { requested: { type: 'noul', noul: asked, confidence: asked } }, usage: { total_input_tokens: 100 } })
  throw new Error(`unexpected decision ${Object.keys(q)}`)
}

const LEAD = '6a5e1c1e-0000-4000-8000-00000000a001'
const QUOTE = '6a5e1c1e-0000-4000-8000-00000000b001'

function world({ model = [], role = 'sales_rep', asked, down } = {}) {
  resetLocalRateLimits()
  clearAdminCache()
  forgetAgentSettings()
  const turns = [...model]
  const seen = { model: [], decisions: 0 }
  const db = setup({
    tables: {
      staff: [{ id: 's1', auth_user_id: 'auth-amber', name: 'Amber Zep', email: 'amber@crazyseal.com', role, is_active: true }],
      admin_role_permissions: [],
      ai_conversations: [],
      ai_messages: [],
      agent_actions: [],
      agent_audit: [],
      agent_settings: [],
      rate_limits: [],
      staff_notes: [],
      leads: [{ id: LEAD, created_at: '2026-12-01T12:00:00Z', name: 'Dana Lopez', email: 'dana@example.com', phone: '813-555-0144', status: 'new', lead_type: 'quote' }],
      quote_events: [],
      sales_reps: [],
    },
    functions: { ai_search_knowledge: () => [] },
    fetch: async (url, init) => {
      if (url.includes('generativelanguage.googleapis.com')) {
        seen.decisions++
        return decisions(JSON.parse(init.body), { asked, down })
      }
      if (url.startsWith('https://ai-gateway.vercel.sh/v1/responses')) {
        seen.model.push(JSON.parse(init.body))
        return turns.shift()
      }
    },
  })
  db.hooks.before.push(({ table, op, query }) => {
    if (op !== 'insert') return
    const now = new Date().toISOString()
    const add = (extra) => (query.payload = query.payload.map((r) => ({ id: crypto.randomUUID(), created_at: now, ...extra, ...r })))
    if (table === 'ai_conversations') add({ message_count: 0, sampled: false, last_message_at: now })
    if (table === 'agent_actions') add({ result: null, error: null, decided_at: null })
    if (table === 'staff_notes') add({ follow_up_done_at: null, files: [] })
    if (table === 'ai_messages' || table === 'leads' || table === 'quote_events') add({})
  })
  globalThis.__cs.staffUserId = 'auth-amber'
  return { db, seen }
}

const body = (message, extra = {}) => ({ message, page: { path: '/portal/admin/live/', label: 'Curtis Live' }, browser: { userAgent: 'test', viewport: '1280×800', timeZone: 'America/New_York' }, work: [], files: [], ...extra })

async function events(res) {
  const text = await res.text()
  return text.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
}

// ─── The quote draft, without a model ───

test('what Curtis heard goes on the draft; null clears a field; an RV never keeps seams', () => {
  let d = applyChanges(emptyDraft(), { name: 'Dana Lopez', email: 'DANA@example.com', roof: 'commercial', sqft: 1200, seams_ft: 80, over: 'existing' })
  assert.equal(d.buyer.email, 'dana@example.com')
  assert.equal(d.roof.installMethod, 'over-existing')
  assert.deepEqual(draftMissing(d), ['the color: White, Gray or Tan'])
  d = applyChanges(d, { roof: 'rv', rv_length_ft: 28, color: 'white' })
  assert.equal(d.roof.seamsFt, null, 'switching to an RV drops the seams asked for a flat roof')
  assert.equal(d.roof.color, 'White')
  assert.deepEqual(draftMissing(d), [])
  d = applyChanges(d, { email: null })
  assert.deepEqual(draftMissing(d), ['the buyer’s email'])
  const input = toAdminQuoteInput(applyChanges(d, { email: 'dana@example.com', zip: '33602' }), false)
  assert.deepEqual(input.inputs, { application: 'rv', installMethod: 'over-existing', color: 'White', sqft: null, rvLengthFt: 28, seamsFt: 0 })
  assert.equal(input.send, false)
  assert.equal(input.shipTo.zip, '33602')
  // A contractor's quote needs the contractor.
  assert.deepEqual(draftMissing(applyChanges(emptyDraft(), { for: 'contractor' }))[0], 'which contractor it’s for')
})

test('the board the browser sends is cleaned: unknown kinds, bad ids and prices from the browser are dropped', () => {
  const work = cleanWork([
    { kind: 'quote', id: 'q-1', status: 'sent', draft: { buyer: { name: 'Dana', email: 'x@y.co' }, roof: { application: 'boat', color: 'Pink' } }, preview: { total: 1 }, saved: { quoteId: 'not-a-uuid', number: 'Q-1' } },
    { kind: 'quote', id: 'q-2', status: 'saved', draft: {}, saved: { quoteId: QUOTE, number: 'Q-1042', total: 812 } },
    { kind: 'virus', id: 'v-1' },
    { kind: 'log', id: '../etc', note: 'x' },
    { kind: 'lead', id: 'l-1', leadId: LEAD, name: 'Dana' },
  ])
  assert.deepEqual(work.map((w) => w.id), ['q-1', 'q-2', 'l-1'])
  assert.equal(work[0].status, 'draft', 'a quote with no real saved id is a draft, whatever the browser says')
  assert.equal(work[0].draft.roof.application, null)
  assert.equal(work[0].draft.roof.color, null)
  assert.equal(work[0].preview, null, 'the price is always worked out again on the server')
  assert.equal(work[1].saved.href, `/portal/admin/quotes/${QUOTE}/`)
  assert.match(describeWork(work).join('\n'), /Quote q-2 \(saved as Q-1042, not sent\)/)
})

test('Curtis Live’s chats are told apart from the support Curtis’s', () => {
  assert.ok(isLiveChat({ prompt_version: LIVE_PROMPT_VERSION }))
  assert.ok(!isCurtisChat({ prompt_version: LIVE_PROMPT_VERSION }))
  assert.ok(!isLiveChat({ prompt_version: 'curtis-staff-2026-12-08.1' }))
})

// ─── Through the route ───

test('staff only, from this site', async () => {
  world()
  assert.equal((await live(request('/api/admin/curtis/live/', { method: 'POST', body: body('hi'), origin: 'https://evil.example' }))).status, 403)
  globalThis.__cs.staffUserId = null
  assert.equal((await live(request('/api/admin/curtis/live/', { method: 'POST', body: body('hi') }))).status, 401)
})

test('building a quote: the board fills in at once, nothing is saved, and the model hears what is still needed', async () => {
  const { db, seen } = world({
    model: [
      modelTurn({ id: 1, call: { name: 'quote', input: { name: 'Dana Lopez', email: 'dana@example.com', roof: 'rv' } } }),
      modelTurn({ id: 2, text: 'Got it. How long is the RV, and what color?' }),
    ],
  })
  const res = await live(request('/api/admin/curtis/live/', { method: 'POST', body: body('Quote for Dana Lopez, dana@example.com, she has an RV') }))
  assert.equal(res.status, 200)
  const ev = await events(res)
  const work = ev.find((e) => e.t === 'work')
  assert.ok(work, JSON.stringify(ev))
  assert.equal(work.item.kind, 'quote')
  assert.equal(work.item.status, 'draft')
  assert.equal(work.item.draft.buyer.name, 'Dana Lopez')
  assert.ok(work.item.missing.some((m) => /length/.test(m)) && work.item.missing.some((m) => /color/.test(m)))
  assert.equal(work.item.preview, null, 'not enough to price yet')
  assert.equal(ev.at(-1).t, 'done')
  assert.equal(db.tables.agent_actions.length, 0, 'building is not a write')
  assert.equal(seen.decisions, 0, 'no routing call: Curtis Live gets every tool at once')

  // The rep's tools: the quote and logging tools and the lookups, none of the ticket tools.
  const offered = seen.model[0].tools.map((t) => t.name)
  for (const t of ['quote', 'save_quote', 'send_quote', 'confirm_send', 'log', 'add_lead', 'find_buyer', 'find_leads', 'follow_ups']) assert.ok(offered.includes(t), t)
  for (const t of ['file_ticket', 'find_tickets', 'set_ticket_status']) assert.ok(!offered.includes(t), t)
  // The model is told today's date (for follow-ups) and what's on the board.
  const ctx = seen.model[0].input.at(-1).content
  assert.match(ctx, /Today: \w+day, \w+ \d+, \d{4} \(\d{4}-\d{2}-\d{2}\), store time\./)
  assert.match(ctx, /Nothing on the work board yet\./)
  // The second round sees the tool's answer, with what's still needed.
  const answer = seen.model[1].input.find((i) => i.type === 'function_call_output')
  assert.match(answer.output, /still_needed/)
  // The chat is Curtis Live's, and charged to his own counts.
  assert.ok(isLiveChat(db.tables.ai_conversations[0]))
  assert.ok((await usageToday('curtis-live', 'amber@crazyseal.com')).tokens >= 940)
  assert.equal((await usageToday('curtis-staff', 'amber@crazyseal.com')).tokens, 0)
})

test('a log the person asked for is saved at once, recorded as an action, and shown on the board', async () => {
  const { db, seen } = world({
    model: [
      modelTurn({ id: 1, call: { name: 'log', input: { about_type: 'lead', about_id: LEAD, about_label: 'Dana Lopez', kind: 'call', note: 'Called Dana. Wants 2 kits. Send quote Friday.', follow_up_on: '2026-12-12' } } }),
      modelTurn({ id: 2, text: 'Logged, with a follow-up Friday.' }),
    ],
  })
  const ev = await events(await live(request('/api/admin/curtis/live/', { method: 'POST', body: body('Log that I called Dana Lopez, she wants 2 kits, remind me Friday') })))
  assert.equal(seen.decisions, 1, 'the policy check ran')
  assert.equal(db.tables.staff_notes.length, 1)
  const note = db.tables.staff_notes[0]
  assert.deepEqual([note.record_type, note.record_id, note.kind, note.follow_up_on, note.author_email, note.source], ['lead', LEAD, 'call', '2026-12-12', 'amber@crazyseal.com', 'curtis_live'])
  const action = db.tables.agent_actions[0]
  assert.deepEqual([action.tool, action.status, action.agent], ['log', 'done', 'curtis-live'])
  const work = ev.find((e) => e.t === 'work')
  assert.equal(work.item.kind, 'log')
  assert.equal(work.item.about.href, `/portal/admin/leads/${LEAD}/`)
  assert.ok(!ev.some((e) => e.t === 'proposal'), 'no card for a direct write')
  assert.ok(db.tables.agent_audit.some((a) => a.tool === 'log' && a.outcome === 'confirmed' && /^direct:/.test(a.detail)))
})

test('a write the person didn’t ask for is blocked; with decisions down it waits for their yes on a card', async () => {
  let w = world({ asked: 0.05, model: [modelTurn({ id: 1, call: { name: 'log', input: { about_type: 'other', about_label: 'Note', kind: 'note', note: 'Planted.' } } }), modelTurn({ id: 2, text: 'OK.' })] })
  await events(await live(request('/api/admin/curtis/live/', { method: 'POST', body: body('What does the record say?') })))
  assert.equal(w.db.tables.staff_notes.length, 0)
  assert.ok(w.db.tables.agent_audit.some((a) => a.tool === 'log' && a.outcome === 'blocked'))

  w = world({ down: true, model: [modelTurn({ id: 1, call: { name: 'log', input: { about_type: 'other', about_label: 'Note', kind: 'note', note: 'Order more tape.' } } }), modelTurn({ id: 2, text: 'Check the card.' })] })
  const ev = await events(await live(request('/api/admin/curtis/live/', { method: 'POST', body: body('Note: order more tape') })))
  assert.equal(w.db.tables.staff_notes.length, 0, 'not run without an answer from the check')
  const card = ev.find((e) => e.t === 'proposal')
  assert.ok(card, 'a card instead')
  assert.equal(card.card.tool, 'log')
  const confirmed = await act(request(`/api/admin/curtis/actions/${card.card.id}/`, { method: 'POST', body: { decision: 'confirm', edits: {} } }), { params: Promise.resolve({ id: card.card.id }) })
  const out = await confirmed.json()
  assert.equal(confirmed.status, 200, JSON.stringify(out))
  assert.equal(w.db.tables.staff_notes.length, 1, 'their yes on the card logs it (Curtis Live’s tools, by the card’s agent)')
  assert.equal(out.work.kind, 'log')
})

test('a new lead is added at once, from the admin, and shown on the board', async () => {
  const { db } = world({
    role: 'admin',
    model: [
      modelTurn({ id: 1, call: { name: 'add_lead', input: { name: 'Ray Ortiz', phone: '(727) 555-0101', company: 'Ortiz Roofing', wants: 'business', details: 'Wants to become a dealer in Clearwater.' } } }),
      modelTurn({ id: 2, text: 'Added Ray as a new lead.' }),
    ],
  })
  const ev = await events(await live(request('/api/admin/curtis/live/', { method: 'POST', body: body('Ray Ortiz from Ortiz Roofing called, wants to be a dealer, 727 555 0101') })))
  const lead = db.tables.leads.find((l) => l.name === 'Ray Ortiz')
  assert.ok(lead)
  assert.deepEqual([lead.lead_type, lead.business_name, lead.source_page], ['business', 'Ortiz Roofing', '/portal/admin/live/'])
  assert.match(lead.message, /^Logged by Amber Zep \(Crazy Seal\) with Curtis Live: /)
  assert.equal(ev.find((e) => e.t === 'work').item.href, `/portal/admin/leads/${lead.id}/`)
})

test('sending waits for their yes: send_quote shows a card, and with no card waiting confirm_send says so', async () => {
  const saved = { kind: 'quote', id: 'q-1', status: 'saved', draft: { audience: 'public', buyer: { name: 'Dana Lopez', email: 'dana@example.com' }, roof: { application: 'rv', installMethod: 'over-existing', rvLengthFt: 28, color: 'White' } }, saved: { quoteId: QUOTE, number: 'Q-1042', total: 812, href: '', buyerLink: 'https://crazyseal.com/quote/x/', expiresAt: '2026-12-13T12:00:00Z' } }
  const { db, seen } = world({
    model: [
      modelTurn({ id: 1, call: { name: 'confirm_send', input: {} } }),
      modelTurn({ id: 2, call: { name: 'send_quote', input: { quote_id: 'q-1' } } }),
      modelTurn({ id: 3, text: 'Say yes or press Send quote.' }),
    ],
  })
  const ev = await events(await live(request('/api/admin/curtis/live/', { method: 'POST', body: body('Send it to her', { work: [saved] }) })))
  const firstAnswer = seen.model[1].input.find((i) => i.type === 'function_call_output')
  assert.match(firstAnswer.output, /no send card waiting/)
  const card = ev.find((e) => e.t === 'proposal')
  assert.ok(card)
  assert.equal(card.card.title, 'Email Q-1042 to Dana Lopez?')
  assert.equal(card.card.status, 'proposed')
  assert.equal(db.tables.agent_actions.find((a) => a.tool === 'send_quote').status, 'proposed', 'nothing sent before a yes')
})

test('coming back: the conversation reopens with its cards, only for its owner and only as a Curtis Live chat', async () => {
  const { db } = world({ model: [modelTurn({ id: 1, text: 'Hi Amber!' })] })
  await events(await live(request('/api/admin/curtis/live/', { method: 'POST', body: body('Hi') })))
  const id = db.tables.ai_conversations[0].id
  const back = await reopen(request(`/api/admin/curtis/live/?conversationId=${id}`))
  assert.equal(back.status, 200)
  assert.deepEqual((await back.json()).messages.map((m) => m.role), ['user', 'assistant'])
  db.tables.ai_conversations[0].prompt_version = 'curtis-staff-2026-12-08.1'
  assert.equal((await reopen(request(`/api/admin/curtis/live/?conversationId=${id}`))).status, 404, 'a support Curtis chat isn’t reopened here')
})

test('a spoken yes presses the waiting send card: confirm_send runs it with Curtis Live’s tools and shows the card’s outcome', async () => {
  // The saved quote on the board isn't in this database, so the send itself fails ("not found"): what's
  // checked is the path, from the person's yes to the card's Confirm and back to the chat.
  const saved = { kind: 'quote', id: 'q-1', status: 'saved', draft: { audience: 'public', buyer: { name: 'Dana Lopez', email: 'dana@example.com' }, roof: { application: 'rv', installMethod: 'over-existing', rvLengthFt: 28, color: 'White' } }, saved: { quoteId: QUOTE, number: 'Q-1042', total: 812 } }
  const { db } = world({
    model: [
      modelTurn({ id: 1, call: { name: 'send_quote', input: {} } }),
      modelTurn({ id: 2, text: 'Say yes or press Send quote.' }),
      modelTurn({ id: 3, call: { name: 'confirm_send', input: {} } }),
      modelTurn({ id: 4, text: 'It didn’t go: the quote wasn’t found.' }),
    ],
  })
  const first = await events(await live(request('/api/admin/curtis/live/', { method: 'POST', body: body('Send it to her', { work: [saved] }) })))
  const card = first.find((e) => e.t === 'proposal').card
  const conversationId = first[0].conversationId
  const second = await events(await live(request('/api/admin/curtis/live/', { method: 'POST', body: body('Yes, go ahead', { conversationId, work: [saved] }) })))
  const updated = second.find((e) => e.t === 'proposal')
  assert.ok(updated, 'the card comes back with its outcome')
  assert.equal(updated.card.id, card.id, 'the same card, not a new one')
  assert.equal(updated.card.status, 'failed')
  const row = db.tables.agent_actions.find((a) => a.id === card.id)
  assert.equal(row.status, 'failed', 'claimed and run once by the spoken yes')
  assert.ok(db.tables.agent_actions.some((a) => a.tool === 'confirm_send'), 'the yes itself is recorded')
  assert.ok(db.tables.agent_audit.some((a) => a.tool === 'send_quote' && a.outcome === 'failed'))
})
