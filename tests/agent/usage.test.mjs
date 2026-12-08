// The usage page's controls (developers only): the switch that turns Crazy Curtis off for everyone,
// and limit overrides. And the usage numbers it shows, per person and per day.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup } from '../helpers.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'publishable'
process.env.AI_GATEWAY_API_KEY = 'gw-key'
delete process.env.CURTIS

const { setCurtisOn, saveAgentLimits } = await import('@/lib/agent/settings-actions')
const { curtisStatus, agentSettings, forgetAgentSettings } = await import('@/lib/agent/limits')
const { curtisUsage } = await import('@/lib/agent/usage')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')

function world(role, tables = {}) {
  clearAdminCache()
  forgetAgentSettings()
  const db = setup({ tables: { staff: [{ id: 's', auth_user_id: 'auth', name: 'Eric', email: 'eric@companyengineers.com', role, is_active: true }], admin_role_permissions: [], admin_access_log: [], agent_settings: [], ...tables } })
  globalThis.__cs.staffUserId = 'auth'
  return db
}

test('only developers can flip the switch or change limits', async () => {
  world('admin')
  await assert.rejects(setCurtisOn(false), /NEXT_REDIRECT.*no-access/)
  const form = new FormData()
  form.set('userCostPerDayUsd', '3')
  await assert.rejects(saveAgentLimits(null, form), /NEXT_REDIRECT.*no-access/)
})

test('the switch turns Curtis off for everyone, and on again; it is logged', async () => {
  const db = world('developer')
  assert.equal((await curtisStatus()).available, true)
  assert.equal((await setCurtisOn(false)).ok, true)
  const off = await curtisStatus()
  assert.deepEqual([off.available, off.reason], [false, 'off'])
  assert.equal(db.tables.admin_access_log[0].action, 'curtis_settings')
  assert.equal((await setCurtisOn(true)).ok, true)
  assert.equal((await curtisStatus()).available, true)
})

test('limit boxes: a number replaces the default, empty goes back to it, nonsense is refused', async () => {
  world('developer')
  const form = new FormData()
  form.set('userCostPerDayUsd', '3.5')
  form.set('turnsPerChat', '')
  assert.equal((await saveAgentLimits(null, form)).ok, true)
  const s = await agentSettings()
  assert.equal(s.limits.userCostPerDayUsd, 3.5)
  assert.equal(s.limits.turnsPerChat, 40)
  const bad = new FormData()
  bad.set('toolCallsPerTurn', '-2')
  assert.equal((await saveAgentLimits(null, bad)).ok, false)
  const tooLong = new FormData()
  tooLong.set('turnTimeoutMs', '300000')
  assert.deepEqual(await saveAgentLimits(null, tooLong), { ok: false, error: 'Time per message (ms): 110,000 at most.' })
})

test('before migration 059 the controls say what to apply', async () => {
  const db = world('developer')
  db.guards.push(({ table, query }) => {
    if (table === 'agent_settings') query.failWith = { code: 'PGRST205', message: "Could not find the table 'public.agent_settings'" }
  })
  const original = console.error
  console.error = () => {}
  try {
    assert.deepEqual(await setCurtisOn(false), { ok: false, error: 'Apply migration 059_agent_support.sql first.' })
    assert.equal((await curtisStatus()).available, true, 'and Curtis stays on: the default')
  } finally {
    console.error = original
  }
})

test('usage: today per person and per day, Curtis’s chats only', async () => {
  const now = new Date().toISOString()
  world('developer', {
    ai_conversations: [
      { id: 'c1', assistant: 'staff', staff_email: 'amber@crazyseal.com', prompt_version: 'curtis-staff-2026-12-08.1', last_message_at: now },
      { id: 'c2', assistant: 'staff', staff_email: 'mike@crazyseal.com', prompt_version: '2026-11-09.1', last_message_at: now },
    ],
    ai_messages: [
      { conversation_id: 'c1', role: 'user', created_at: now },
      { conversation_id: 'c1', role: 'assistant', input_tokens: 900, output_tokens: 100, cost_usd: 0.002, model: 'gpt-6.1-terra', created_at: now },
      { conversation_id: 'c1', role: 'assistant', input_tokens: null, output_tokens: null, cost_usd: null, model: 'agent-action', created_at: now },
      { conversation_id: 'c2', role: 'user', created_at: now },
    ],
    agent_audit: [
      { agent: 'curtis-staff', tool: 'decisions:route_turn', outcome: 'ok', ms: 180, actor_email: 'amber@crazyseal.com', cost_usd: 0.0001, created_at: now },
      { agent: 'curtis-staff', tool: 'find_orders', outcome: 'ok', ms: 400, actor_email: 'amber@crazyseal.com', created_at: now },
      { agent: 'curtis-staff', tool: 'limits', outcome: 'capped', detail: 'user_rate', actor_email: 'amber@crazyseal.com', created_at: now },
    ],
    agent_actions: [],
  })
  const u = await curtisUsage()
  assert.deepEqual(u.today, [{ email: 'amber@crazyseal.com', messages: 1, tokens: 1000, costUsd: 0.002, decisionsCostUsd: 0.0001 }], 'the old staff Assistant’s chats are not counted')
  assert.equal(u.days[0].people, 1)
  assert.deepEqual(u.limitHits, [{ limit: 'user_rate', count: 1 }])
  assert.deepEqual(u.tools.map((t) => t.tool).sort(), ['decisions:route_turn', 'find_orders'])
})
