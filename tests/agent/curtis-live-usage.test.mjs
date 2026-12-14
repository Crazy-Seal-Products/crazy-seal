// Curtis Live usage, for developers (Admin > AI review > Curtis Live usage): what counts toward his
// estimated cost (AI answers, quick decisions, voice minutes), his voice conversations and how they
// ended, tools, cards, and the per-day and per-person numbers. Read from rows already saved.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup } from '../helpers.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'publishable'
process.env.SUPABASE_SECRET_KEY ||= 'test-secret-key'
for (const k of ['AI_LIVE_VOICE', 'CURTIS_VOICE_SITE_MINUTES_PER_DAY', 'CURTIS']) delete process.env[k]

const { summarizeLiveUsage, liveUsage } = await import('@/lib/agent/live/usage')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')

const at = (minutesAgo) => new Date(Date.now() - minutesAgo * 60_000).toISOString()
const LIVE = 'curtis-live-2026-12-12.4'

const conversations = [
  { id: 'c1', staff_email: 'Amber@CrazySeal.com', prompt_version: LIVE },
  { id: 'c2', staff_email: 'ben@crazyseal.com', prompt_version: LIVE },
  // The support Curtis's chat: not his.
  { id: 'c3', staff_email: 'amber@crazyseal.com', prompt_version: 'curtis-staff-2026-12-01' },
]
const msg = (conversation_id, role, extra = {}) => ({ conversation_id, role, model: null, ttft_ms: null, total_ms: null, input_tokens: null, cached_tokens: null, output_tokens: null, cost_usd: null, error: null, created_at: at(30), ...extra })
const messages = [
  msg('c1', 'user'),
  msg('c1', 'assistant', { model: 'gpt-6-luna', ttft_ms: 900, total_ms: 3000, input_tokens: 1000, cached_tokens: 800, output_tokens: 50, cost_usd: '0.0010' }),
  msg('c1', 'user'),
  msg('c1', 'assistant', { model: 'gpt-6-luna', ttft_ms: 1100, total_ms: 5000, input_tokens: 2000, cached_tokens: 1000, output_tokens: 70, cost_usd: 0.002 }),
  // A card's result noted in the chat, and a page fetched directly: not AI answers, no cost.
  msg('c1', 'assistant', { model: 'agent-action', cost_usd: 0 }),
  msg('c1', 'assistant', { model: 'agent-lookup', cost_usd: 0 }),
  msg('c2', 'user'),
  msg('c2', 'assistant', { model: 'gpt-6-luna', error: 'timeout' }),
  // The support Curtis's: left out.
  msg('c3', 'user'),
  msg('c3', 'assistant', { model: 'gpt-6.1-terra', cost_usd: 0.5, total_ms: 30000 }),
]
const audit = [
  { tool: 'voice', outcome: 'ok', ms: null, actor_email: 'amber@crazyseal.com', cost_usd: null, detail: 'started v1: up to 20 min, openai/gpt-live-1.1, voice cedar', created_at: at(40) },
  { tool: 'voice', outcome: 'ok', ms: null, actor_email: 'amber@crazyseal.com', cost_usd: 0.1, detail: 'ended v1: idle, 120 s', created_at: at(38) },
  { tool: 'voice', outcome: 'ok', ms: null, actor_email: 'ben@crazyseal.com', cost_usd: null, detail: 'started v2: up to 20 min, openai/gpt-live-1.1, voice cedar', created_at: at(20) },
  { tool: 'voice', outcome: 'failed', ms: null, actor_email: 'ben@crazyseal.com', cost_usd: 0, detail: 'ended v3: start_failed, 0 s (no microphone)', created_at: at(10) },
  { tool: 'find_buyer', outcome: 'ok', ms: 200, actor_email: 'amber@crazyseal.com', cost_usd: null, detail: null, created_at: at(30) },
  { tool: 'quote', outcome: 'ok', ms: 400, actor_email: 'amber@crazyseal.com', cost_usd: null, detail: null, created_at: at(30) },
  { tool: 'quote', outcome: 'invalid', ms: 10, actor_email: 'amber@crazyseal.com', cost_usd: null, detail: null, created_at: at(30) },
  { tool: 'send_quote', outcome: 'proposed', ms: 50, actor_email: 'amber@crazyseal.com', cost_usd: null, detail: null, created_at: at(30) },
  { tool: 'decisions:check_action', outcome: 'ok', ms: 300, actor_email: 'amber@crazyseal.com', cost_usd: 0.0003, detail: null, created_at: at(30) },
  { tool: 'limits', outcome: 'capped', ms: null, actor_email: 'ben@crazyseal.com', cost_usd: null, detail: 'userMessagesPer5Min', created_at: at(5) },
]
const actions = [
  { tool: 'send_quote', status: 'done', actor_email: 'amber@crazyseal.com', created_at: at(30) },
  { tool: 'send_quote', status: 'cancelled', actor_email: 'amber@crazyseal.com', created_at: at(29) },
  { tool: 'file_ticket', status: 'done', actor_email: 'ben@crazyseal.com', created_at: at(15) },
  { tool: 'file_ticket', status: 'expired', actor_email: 'ben@crazyseal.com', created_at: at(14) },
]

test('his cost is his AI answers, quick decisions and voice minutes; the support Curtis and non-AI notes are left out', () => {
  const u = summarizeLiveUsage({ days: 7, conversations, messages, audit, actions })
  const t = u.totals
  assert.equal(t.conversations, 2)
  assert.equal(t.people, 2)
  assert.equal(t.messages, 3)
  assert.equal(t.answers, 3)
  assert.equal(t.failedAnswers, 1)
  assert.equal(t.timeouts, 1)
  assert.equal(t.directLookups, 1)
  assert.ok(Math.abs(t.aiCostUsd - 0.003) < 1e-9)
  assert.ok(Math.abs(t.decisionsCostUsd - 0.0003) < 1e-9)
  assert.ok(Math.abs(t.voiceCostUsd - 0.1) < 1e-9)
  assert.ok(Math.abs(t.costUsd - 0.1033) < 1e-9)
  assert.ok(Math.abs(t.monthUsd - (0.1033 / 7) * 30) < 1e-9)
  assert.deepEqual([t.inputTokens, t.cachedTokens, t.outputTokens], [3000, 1800, 120])
  assert.deepEqual([t.medianAnswerMs, t.p90AnswerMs, t.medianFirstWordMs], [3000, 5000, 900])
  assert.deepEqual(u.models, [{ model: 'gpt-6-luna', answers: 3, tokens: 3120, costUsd: 0.003, medianMs: 3000, failed: 1 }])
})

test('voice conversations: seconds, cost and how each ended, one still on or never reported', () => {
  const u = summarizeLiveUsage({ days: 7, conversations, messages, audit, actions })
  assert.equal(u.totals.voiceCalls, 3)
  assert.equal(u.totals.voiceSeconds, 120)
  assert.equal(u.voice.longestSeconds, 120)
  const byId = Object.fromEntries(u.voice.calls.map((c) => [c.id, c]))
  assert.deepEqual([byId.v1.reason, byId.v1.seconds, byId.v1.who], ['idle', 120, 'amber@crazyseal.com'])
  assert.equal(byId.v2.reason, null)
  assert.equal(byId.v3.reason, 'start_failed')
  assert.deepEqual(u.voice.calls.map((c) => c.id), ['v3', 'v2', 'v1'])
  assert.deepEqual(Object.fromEntries(u.voice.endings.map((e) => [e.reason, e.count])), { idle: 1, not_reported: 1, start_failed: 1 })
})

test('voice cost is the time it really ran, not the minute each conversation counts against the limits', () => {
  const voiceRows = [
    // Logged from 2026-12-13: counted and real seconds both in the end row, the cost for the real ones.
    { tool: 'voice', outcome: 'ok', ms: null, actor_email: 'amber@crazyseal.com', cost_usd: null, detail: 'started n1: up to 20 min, openai/gpt-live-1.1, voice cedar', created_at: at(20) },
    { tool: 'voice', outcome: 'ok', ms: null, actor_email: 'amber@crazyseal.com', cost_usd: 0.0167, detail: 'ended n1: ended, 60 s, used 20 s', created_at: at(19) },
    // Logged before: only the counted minute. 15 seconds passed between its start and its end.
    { tool: 'voice', outcome: 'ok', ms: null, actor_email: 'amber@crazyseal.com', cost_usd: 0.05, detail: 'started o1: up to 20 min, openai/gpt-live-1.1, voice cedar', created_at: at(10) },
    { tool: 'voice', outcome: 'ok', ms: null, actor_email: 'amber@crazyseal.com', cost_usd: 0.05, detail: 'ended o1: ended, 60 s', created_at: at(9.75) },
    // Before, and longer than a minute: it ran for what was counted.
    { tool: 'voice', outcome: 'ok', ms: null, actor_email: 'amber@crazyseal.com', cost_usd: null, detail: 'started o2: up to 20 min, openai/gpt-live-1.1, voice cedar', created_at: at(8) },
    { tool: 'voice', outcome: 'ok', ms: null, actor_email: 'amber@crazyseal.com', cost_usd: 0.1, detail: 'ended o2: idle, 120 s', created_at: at(5.9) },
  ]
  const u = summarizeLiveUsage({ days: 1, conversations: [], messages: [], audit: voiceRows, actions: [] })
  const byId = Object.fromEntries(u.voice.calls.map((c) => [c.id, c]))
  assert.deepEqual([byId.n1.seconds, byId.n1.counted, byId.n1.estimated, byId.n1.costUsd], [20, 60, false, 0.0167])
  assert.deepEqual([byId.o1.seconds, byId.o1.counted, byId.o1.estimated], [15, 60, true])
  assert.equal(byId.o1.costUsd, 0.0125)
  assert.deepEqual([byId.o2.seconds, byId.o2.counted], [120, 120])
  assert.equal(u.totals.voiceSeconds, 155)
  assert.equal(u.totals.voiceCountedSeconds, 240)
  assert.ok(Math.abs(u.totals.voiceCostUsd - (0.0167 + 0.0125 + 0.1)) < 1e-9)
})

test('tools, cards and limits', () => {
  const u = summarizeLiveUsage({ days: 7, conversations, messages, audit, actions })
  const quote = u.tools.find((x) => x.tool === 'quote')
  assert.deepEqual([quote.calls, quote.worked, quote.failed, quote.avgMs], [2, 1, 1, 205])
  assert.ok(!u.tools.some((x) => x.tool === 'voice' || x.tool === 'limits' || x.tool.startsWith('decisions:')))
  assert.deepEqual([u.totals.toolCalls, u.totals.toolsWorked], [4, 3])
  assert.deepEqual([u.totals.cardsProposed, u.totals.cardsConfirmed, u.totals.quotesSent, u.totals.ticketsFiled], [4, 2, 1, 1])
  assert.deepEqual(u.cards.find((c) => c.tool === 'file_ticket'), { tool: 'file_ticket', proposed: 2, done: 1, cancelled: 0, expired: 1, failed: 0 })
  assert.deepEqual(u.limits, [{ limit: 'userMessagesPer5Min', count: 1 }])
})

test('per person (emails matched whatever their case) and per day', () => {
  const u = summarizeLiveUsage({ days: 7, conversations, messages, audit, actions })
  const amber = u.byPerson.find((p) => p.email === 'amber@crazyseal.com')
  assert.ok(amber)
  assert.equal(u.byPerson.filter((p) => p.email.startsWith('amber')).length, 1)
  assert.deepEqual([amber.conversations, amber.messages, amber.voiceCalls, amber.voiceSeconds], [1, 2, 1, 120])
  assert.ok(Math.abs(amber.aiCostUsd - 0.0033) < 1e-9)
  assert.equal(u.byPerson[0].email, 'amber@crazyseal.com')
  const total = u.byDay.reduce((s, d) => s + d.aiCostUsd + d.voiceCostUsd, 0)
  assert.ok(Math.abs(total - u.totals.costUsd) < 1e-9)
})

test('nothing used: zeros, no divide-by-zero', () => {
  const u = summarizeLiveUsage({ days: 1, conversations: [], messages: [], audit: [], actions: [] })
  assert.equal(u.totals.costUsd, 0)
  assert.equal(u.totals.medianAnswerMs, null)
  assert.equal(u.voice.longestSeconds, 0)
  assert.deepEqual([u.byDay, u.byPerson, u.tools, u.cards, u.models], [[], [], [], [], []])
})

test('read from the database: only the dates picked, only his rows', async () => {
  resetLocalRateLimits()
  clearAdminCache()
  setup({
    tables: {
      ai_conversations: conversations.map((c) => ({ ...c, assistant: 'staff', last_message_at: at(1) })).concat([{ id: 'old', staff_email: 'amber@crazyseal.com', prompt_version: LIVE, assistant: 'staff', last_message_at: at(60 * 24 * 9) }]),
      ai_messages: messages.concat([msg('old', 'user', { created_at: at(60 * 24 * 9) })]),
      agent_audit: [...audit.map((a) => ({ ...a, agent: 'curtis-live' })), { tool: 'find_buyer', outcome: 'ok', ms: 1, actor_email: 'x@y.z', cost_usd: null, detail: null, created_at: at(1), agent: 'curtis-staff' }],
      agent_actions: actions.map((a) => ({ ...a, agent: 'curtis-live' })),
      rate_limits: [],
    },
  })
  const { dayKey } = await import('@/lib/portal/admin/format')
  const { shiftDay } = await import('@/lib/portal/admin/ranges')
  const today = dayKey(new Date())
  const u = await liveUsage({ from: shiftDay(today, -6), to: today, days: 7 })
  assert.equal(u.totals.conversations, 2)
  assert.equal(u.totals.messages, 3)
  assert.equal(u.totals.toolCalls, 4)
  assert.equal(u.totals.voiceCalls, 3)
  assert.equal(u.voiceSettings.on, true)
  assert.equal(u.voiceSettings.siteMinutesPerDay, 1200)
  assert.equal(u.auditMissing, false)
})
