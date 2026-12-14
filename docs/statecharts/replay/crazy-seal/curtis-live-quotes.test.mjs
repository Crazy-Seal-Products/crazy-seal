// Curtis Live's quote tools against Crazy Seal's real quote code (createAdminQuote, resendQuoteLink,
// the pricing engine), with the quote-checkout replay's fakes: a fake database, a fake Shopify, Gmail
// recording each email, and a fake admin sign-in. Nothing reaches a real system.
//
// What a rep sees on the board is what is saved and sent: the draft priced by the engine is the
// quote createAdminQuote saves; saving sends nothing; Send emails the address the quote has now (it
// may have been edited on its page), and the board says so.
// Run with: node --import ./quote-checkout.register.mjs --test curtis-live-quotes.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { liveDrafts, newDb, newShop } from './quote-checkout.fakes.mjs'

process.env.NEXT_PUBLIC_SITE_URL = 'https://crazyseal.com'

const { LIVE_TOOLS } = await import('@/lib/agent/live/tools')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')

const AMBER = { id: '44444444-4444-4444-8444-444444444444', name: 'Amber', staff_email: 'amber@crazyseal.com', is_active: true }
const REP_ADMIN = { email: 'amber@crazyseal.com', name: 'Amber Zep', role: 'sales_rep', via: 'staff' }
const ACTOR = { kind: 'staff', email: 'amber@crazyseal.com', name: 'Amber Zep', role: 'sales_rep', sections: ['today', 'quotes', 'leads', 'customers', 'help'], viewAs: null }

function setup() {
  const db = newDb()
  db.tables.sales_reps.push(AMBER)
  db.tables.leads = []
  db.tables.staff = [{ id: 'staff-amber', email: 'amber@crazyseal.com', name: 'Amber Zep', role: 'sales_rep', is_active: true }]
  db.tables.agent_actions = []
  globalThis.__cs = { db, shop: newShop(), mail: [], admin: REP_ADMIN, rep: AMBER, viewer: null, after: [] }
  clearAdminCache()
  const work = []
  const ctx = {
    agent: 'curtis-live',
    page: { path: '/portal/admin/live/', label: 'Curtis Live' },
    conversationId: null,
    live: {
      work,
      files: [],
      proposedThisTurn: new Set(),
      card: () => {},
      emit: (item) => {
        const at = work.findIndex((w) => w.id === item.id)
        if (at >= 0) work[at] = item
        else work.push(item)
      },
    },
  }
  return { db, ctx, work }
}
const tool = (name) => LIVE_TOOLS.find((t) => t.name === name)
const mail = () => globalThis.__cs.mail

/** The quote tool, as the model calls it: what it heard, priced on the board. */
async function heard(ctx, input) {
  const t = tool('quote')
  const parsed = t.parse(input)
  assert.equal(typeof parsed, 'object', parsed)
  return JSON.parse(await t.run(ACTOR, parsed, ctx))
}
/** A write tool's card and, as Confirm (or a direct write) does, its run with the card's own input. */
async function proposeAndRun(ctx, name, input = {}) {
  const t = tool(name)
  const proposal = await t.propose(ACTOR, t.parse(input), ctx)
  assert.equal(typeof proposal, 'object', proposal)
  const result = await t.execute(ACTOR, t.parse(proposal.input), ctx)
  return { proposal, result }
}

test('the quote Curtis builds is the quote that is saved, and saving sends nothing', async () => {
  const { db, ctx, work } = setup()
  const report = await heard(ctx, { name: 'Dana Lopez', email: 'dana@example.com', phone: '205-555-0100', roof: 'commercial', sqft: 300, over: 'existing', color: 'White' })
  assert.equal(report.still_needed, 'nothing: ready to save')
  const priced = work[0].preview.total

  const { proposal, result } = await proposeAndRun(ctx, 'save_quote')
  assert.equal(proposal.note, 'Saved only: the customer gets nothing until it’s sent.')
  assert.equal(result.ok, true, result.error)
  const quote = db.tables.quotes[0]
  assert.equal(quote.total, priced, 'the price on the board is the price saved')
  assert.equal(quote.email, 'dana@example.com')
  assert.equal(quote.rep_id, AMBER.id, 'the rep who built it owns it')
  assert.equal(db.tables.leads.length, 1, 'a customer quote is also a lead')
  assert.equal(mail().length, 0, 'no email')
  assert.equal(liveDrafts().length, 0, 'no Shopify checkout')
  assert.equal(result.work.status, 'saved')
  assert.equal(result.work.saved.number, quote.number)
})

test('Send emails the quote as it is now: an address edited on its page since is the one on the card, in the email and on the board', async () => {
  const { db, ctx } = setup()
  await heard(ctx, { name: 'Dana Lopez', email: 'dana@example.com', phone: '205-555-0100', roof: 'commercial', sqft: 300, over: 'existing', color: 'White' })
  const saved = await proposeAndRun(ctx, 'save_quote')
  ctx.live.emit(saved.result.work)
  db.tables.quotes[0].email = 'dana.lopez@example.com'

  const { proposal, result } = await proposeAndRun(ctx, 'send_quote')
  assert.equal(proposal.lines.find((l) => l.label === 'To').value, 'Dana Lopez <dana.lopez@example.com>')
  assert.equal(result.ok, true, result.error)
  assert.deepEqual(mail().map((m) => m.to), ['dana.lopez@example.com'])
  assert.equal(result.work.status, 'sent')
  assert.equal(result.work.sent.to, 'dana.lopez@example.com')
  assert.equal(liveDrafts().length, 1, 'with its pay link')
})

test('Send on a quote not saved yet saves and emails it once, and the board keeps its kit', async () => {
  const { db, ctx } = setup()
  await heard(ctx, { name: 'Dana Lopez', email: 'dana@example.com', phone: '205-555-0100', roof: 'commercial', sqft: 300, over: 'existing', color: 'White' })
  const { result } = await proposeAndRun(ctx, 'send_quote')
  assert.equal(result.ok, true, result.error)
  assert.equal(db.tables.quotes.length, 1)
  assert.deepEqual(mail().map((m) => m.to), ['dana@example.com'])
  assert.equal(result.work.status, 'sent')
  assert.ok(result.work.preview?.lines.length, 'the kit stays on the board')
})

test('a rep can’t send another rep’s quote from the board', async () => {
  const { db, ctx } = setup()
  await heard(ctx, { name: 'Dana Lopez', email: 'dana@example.com', phone: '205-555-0100', roof: 'commercial', sqft: 300, over: 'existing', color: 'White' })
  const saved = await proposeAndRun(ctx, 'save_quote')
  ctx.live.emit(saved.result.work)
  db.tables.quotes[0].rep_id = '55555555-5555-4555-8555-555555555555'
  const t = tool('send_quote')
  assert.equal(await t.propose(ACTOR, t.parse({}), ctx), 'That quote belongs to another rep.')
  assert.equal(mail().length, 0)
})

// ── One card per quote: saving, sending or changing it retires the cards still waiting for it ──

const CHAT = '6a5e1c1e-0000-4000-8000-00000000c0c0'
/** A card for the board's quote, as saveProposal leaves it: waiting, made in an earlier message. */
function waitingCard(db, tool, item, extra = {}) {
  const row = {
    id: crypto.randomUUID(), agent: 'curtis-live', conversation_id: CHAT, actor_email: 'amber@crazyseal.com', actor_role: 'sales_rep', view_as_admin: null, tool, risk: 'write',
    input: { quote_id: item.id, item }, summary: { title: tool === 'send_quote' ? 'Save and email this quote to Dana Lopez?' : 'Save this quote?', lines: [], confirmLabel: tool === 'send_quote' ? 'Send quote' : 'Save quote', action: `${tool} for Dana` },
    status: 'proposed', result: null, error: null, created_at: new Date(Date.now() - 60_000).toISOString(), expires_at: new Date(Date.now() + 600_000).toISOString(), decided_at: null, ...extra,
  }
  db.tables.agent_actions.push(row)
  return row
}

test('a send card left waiting is retired when the quote is saved: pressing it later saves and sends nothing', async () => {
  const { db, ctx, work } = setup()
  ctx.conversationId = CHAT
  await heard(ctx, { name: 'Dana Lopez', email: 'dana@example.com', phone: '205-555-0100', roof: 'commercial', sqft: 300, over: 'existing', color: 'White' })
  const card = waitingCard(db, 'send_quote', work[0])
  const { result } = await proposeAndRun(ctx, 'save_quote')
  assert.equal(result.ok, true, result.error)
  assert.equal(db.tables.agent_actions.find((a) => a.id === card.id).status, 'cancelled')
  const { decideAction } = await import('@/lib/agent/registry')
  const pressed = await decideAction({ tools: LIVE_TOOLS, actor: ACTOR, actionId: card.id, decision: 'confirm', onAudit: () => {} })
  assert.equal(pressed.ok, false)
  assert.equal(db.tables.quotes.length, 1, 'one quote, not two')
  assert.equal(mail().length, 0, 'no email')
})

test('a save card waiting for a quote is retired when the quote changes, and by a newer card', async () => {
  const { db, ctx, work } = setup()
  ctx.conversationId = CHAT
  await heard(ctx, { name: 'Dana Lopez', email: 'dana@example.com', phone: '205-555-0100', roof: 'commercial', sqft: 300, over: 'existing', color: 'White' })
  const stale = waitingCard(db, 'save_quote', work[0])
  await heard(ctx, { quote_id: work[0].id, sqft: 3000 })
  assert.equal(db.tables.agent_actions.find((a) => a.id === stale.id).status, 'cancelled', 'the old roof can’t be saved any more')
  const older = waitingCard(db, 'save_quote', work[0])
  const t = tool('send_quote')
  assert.equal(typeof (await t.propose(ACTOR, t.parse({}), ctx)), 'object')
  assert.equal(db.tables.agent_actions.find((a) => a.id === older.id).status, 'cancelled', 'the newer card replaces it')
})

test('a spoken yes presses a waiting save card too (a contractor’s quote asks first)', async () => {
  const { db, ctx, work } = setup()
  ctx.conversationId = CHAT
  await heard(ctx, { name: 'Dana Lopez', email: 'dana@example.com', phone: '205-555-0100', roof: 'commercial', sqft: 300, over: 'existing', color: 'White' })
  const card = waitingCard(db, 'save_quote', work[0])
  const yes = tool('confirm_send')
  const proposal = await yes.propose(ACTOR, yes.parse({}), ctx)
  assert.equal(typeof proposal, 'object', proposal)
  assert.equal(proposal.input.action_id, card.id)
  const result = await yes.execute(ACTOR, yes.parse(proposal.input), ctx)
  assert.equal(result.ok, true, result.error)
  assert.equal(db.tables.quotes.length, 1)
  assert.equal(db.tables.agent_actions.find((a) => a.id === card.id).status, 'done')
})

test('Send stops if the saved quote changed after its card was shown', async () => {
  const { db, ctx } = setup()
  await heard(ctx, { name: 'Dana Lopez', email: 'dana@example.com', phone: '205-555-0100', roof: 'commercial', sqft: 300, over: 'existing', color: 'White' })
  const saved = await proposeAndRun(ctx, 'save_quote')
  ctx.live.emit(saved.result.work)
  const t = tool('send_quote')
  const proposal = await t.propose(ACTOR, t.parse({}), ctx)
  db.tables.quotes[0].email = 'someone.else@example.com'
  const result = await t.execute(ACTOR, t.parse(proposal.input), ctx)
  assert.equal(result.ok, false)
  assert.match(result.error, /changed after this card was shown/)
  assert.equal(mail().length, 0)
})

test('a board that missed the save (a dropped response) can’t save the quote twice: Send goes as the saved quote', async () => {
  const { db, ctx, work } = setup()
  ctx.conversationId = CHAT
  await heard(ctx, { name: 'Dana Lopez', email: 'dana@example.com', phone: '205-555-0100', roof: 'commercial', sqft: 300, over: 'existing', color: 'White' })
  const card = waitingCard(db, 'send_quote', work[0])
  const { decideAction } = await import('@/lib/agent/registry')
  const pressed = await decideAction({ tools: LIVE_TOOLS, actor: ACTOR, actionId: card.id, decision: 'confirm', onAudit: () => {} })
  assert.equal(pressed.ok, true, pressed.error)
  assert.equal(db.tables.quotes.length, 1)
  // The board never heard (work[0] is still "not saved yet"); they ask to send again.
  assert.equal(work[0].status, 'draft')
  const t = tool('send_quote')
  const proposal = await t.propose(ACTOR, t.parse({}), ctx)
  assert.equal(typeof proposal, 'object', proposal)
  assert.match(proposal.title, new RegExp(db.tables.quotes[0].number), 'the card is for the quote already saved')
  assert.equal(work[0].status, 'saved', 'and the board catches up')
  const again = await t.execute(ACTOR, t.parse(proposal.input), ctx)
  assert.equal(again.ok, true, again.error)
  assert.equal(db.tables.quotes.length, 1, 'still one quote')
  assert.equal(mail().length, 2, 'sent again, as the same quote')
})

test('Send on a draft stops if the price changed after its card was shown', async () => {
  const { db, ctx } = setup()
  await heard(ctx, { name: 'Dana Lopez', email: 'dana@example.com', phone: '205-555-0100', roof: 'commercial', sqft: 300, over: 'existing', color: 'White' })
  const t = tool('send_quote')
  const proposal = await t.propose(ACTOR, t.parse({}), ctx)
  db.tables.pricing_settings[0].offer_discount_pct = 20
  const result = await t.execute(ACTOR, t.parse(proposal.input), ctx)
  assert.equal(result.ok, false)
  assert.match(result.error, /price changed since this card was shown/)
  assert.equal(db.tables.quotes.length, 0)
  assert.equal(mail().length, 0)
})
