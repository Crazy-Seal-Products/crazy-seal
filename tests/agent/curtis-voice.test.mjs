// Talking with Curtis Live out loud (src/lib/agent/live/voice.ts): the start route (staff only, from
// this site, today's minutes, a single-use GPT-Live pass, the gateway key kept on the server, his
// instructions), the minutes route (the signed ticket, held to real time), the captions and the
// hand-off text. The gateway is mocked at fetch; nothing here reaches it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, request } from '../helpers.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'publishable'
process.env.SUPABASE_SECRET_KEY ||= 'test-secret-key'
const VOICE_ENV = ['AI_LIVE_VOICE', 'AI_LIVE_VOICE_MODEL', 'AI_LIVE_VOICE_NAME', 'CURTIS_VOICE_SESSION_MINUTES', 'CURTIS_VOICE_MINUTES_PER_DAY', 'CURTIS_VOICE_SITE_MINUTES_PER_DAY']
for (const k of ['OPENAI_API_KEY', 'VERCEL', 'VERCEL_OIDC_TOKEN', 'VERCEL_OIDC_TOKEN_FILE', 'AI_LIVE_MODEL', 'CURTIS', ...VOICE_ENV]) delete process.env[k]
process.env.AI_GATEWAY_API_KEY = 'gw-key'

const { POST: startVoice } = await import('@/app/api/admin/curtis/live/voice/route')
const { POST: reportVoice } = await import('@/app/api/admin/curtis/live/voice/usage/route')
const voice = await import('@/lib/agent/live/voice')
const session = await import('@/lib/agent/live/voice-session')
const { buildVoiceInstructions } = await import('@/lib/agent/live/voice-prompt')
const { forgetAgentSettings, usageToday } = await import('@/lib/agent/limits')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')

const CLIENT_SECRETS = 'https://ai-gateway.vercel.sh/v1/realtime/client-secrets'

function world({ role = 'sales_rep', answer = () => Response.json({ token: 'vcst_live_once', expiresAt: 1_900_000_000 }) } = {}) {
  resetLocalRateLimits()
  clearAdminCache()
  forgetAgentSettings()
  const seen = []
  const db = setup({
    tables: {
      staff: [
        { id: 's1', auth_user_id: 'auth-amber', name: 'Amber Zep', email: 'amber@crazyseal.com', role, is_active: true },
        { id: 's2', auth_user_id: 'auth-ben', name: 'Ben Ortiz', email: 'ben@crazyseal.com', role: 'sales_rep', is_active: true },
      ],
      admin_role_permissions: [],
      agent_audit: [],
      agent_settings: [],
      rate_limits: [],
    },
    fetch: async (url, init) => {
      if (url === CLIENT_SECRETS) {
        seen.push({ headers: Object.fromEntries(new Headers(init.headers)), body: JSON.parse(init.body) })
        return answer()
      }
    },
  })
  globalThis.__cs.staffUserId = 'auth-amber'
  return { db, seen }
}

const start = (body = { work: [] }, opts = {}) => startVoice(request('/api/admin/curtis/live/voice/', { method: 'POST', body, ...opts }))
const report = (body, opts = {}) => reportVoice(request('/api/admin/curtis/live/voice/usage/', { method: 'POST', body, ...opts }))

async function withEnv(vars, fn) {
  const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]))
  const set = (v) => Object.entries(v).forEach(([k, x]) => (x == null ? delete process.env[k] : (process.env[k] = x)))
  set(vars)
  try {
    return await fn()
  } finally {
    set(before)
  }
}

// ─── Starting a conversation ───

test('a signed-in rep gets a single-use GPT-Live pass and what to send first; the gateway key never leaves', async () => {
  const { db, seen } = world()
  const work = [{ kind: 'quote', id: 'q-1', status: 'draft', draft: { audience: 'public', buyer: { name: 'Dana Lopez' }, roof: { application: 'rv', rvLengthFt: 28 } } }]
  const res = await start({ work })
  assert.equal(res.status, 200)
  const raw = await res.text()
  assert.ok(!raw.includes('gw-key'), 'the gateway key is never in the answer')
  const data = JSON.parse(raw)

  assert.equal(seen.length, 1)
  assert.deepEqual(seen[0].body, { model: 'openai/gpt-live-1.1', routeKind: 'live' })
  assert.equal(seen[0].headers.authorization, 'Bearer gw-key')
  assert.equal(seen[0].headers['ai-gateway-auth-method'], 'api-key')

  assert.equal(data.token, 'vcst_live_once')
  assert.equal(data.socketUrl, 'wss://ai-gateway.vercel.sh/v1/live/sessions')
  assert.equal(data.maxSeconds, 20 * 60)
  assert.equal(data.start.model, 'openai/gpt-live-1.1')
  assert.equal(data.start.store, false)
  assert.deepEqual(data.start.delegation, { type: 'client' })
  assert.deepEqual(data.start.audio, { format: { type: 'audio/pcm', rate: 24000 }, output: { voice: 'cedar' } })
  // His instructions: who he's talking with, the board as it is, and to hand the work off.
  assert.match(data.start.instructions, /talking out loud with Amber \(Sales rep\)/)
  assert.match(data.start.instructions, /Quote q-1 \(not saved yet\)/)
  assert.match(data.start.instructions, /delegate it to your background work right away/)
  assert.match(data.start.instructions, /Delegate “file a support ticket” or “report what just happened” immediately/)
  assert.match(data.start.instructions, /Only after success, say the ticket number/)
  assert.match(data.start.instructions, /Never make up a price/)
  assert.match(data.start.instructions, /Be a partner, not a yes-man/)
  assert.match(data.start.instructions, /about 20 minutes/)
  // The ticket is Amber's and readable only with the server's secret.
  const ticket = session.readVoiceTicket(data.session, 'amber@crazyseal.com')
  assert.equal(ticket.email, 'amber@crazyseal.com')
  assert.equal(ticket.maxSeconds, 1200)
  assert.equal(session.readVoiceTicket(data.session, 'ben@crazyseal.com'), null)
  // Its first minute is counted at once: starting is never free.
  assert.equal(ticket.charged, 60)
  assert.equal((await session.voiceSecondsToday('amber@crazyseal.com')).person, 60)
  // The start is in the audit log.
  assert.equal(db.tables.agent_audit.length, 1)
  assert.equal(db.tables.agent_audit[0].tool, 'voice')
  assert.match(db.tables.agent_audit[0].detail, /^started .+ up to 20 min, openai\/gpt-live-1\.1, voice cedar$/)
})

test('signed out: 401; another site: 403; neither reaches the gateway', async () => {
  const { seen } = world()
  assert.equal((await start(undefined, { origin: 'https://evil.example' })).status, 403)
  globalThis.__cs.staffUserId = null
  assert.equal((await start()).status, 401)
  assert.equal(seen.length, 0)
})

test('switched off, or no gateway credential: 503 with a code, so Talk falls back to live words', async () => {
  const { seen } = world()
  await withEnv({ AI_LIVE_VOICE: 'off' }, async () => {
    const res = await start()
    assert.equal(res.status, 503)
    assert.equal((await res.json()).code, 'off')
  })
  await withEnv({ AI_GATEWAY_API_KEY: null }, async () => {
    const res = await start()
    assert.equal(res.status, 503)
    assert.equal((await res.json()).code, 'not_configured')
  })
  assert.equal(seen.length, 0)
})

test('the model, his voice and the limits can be changed without code; an unknown voice keeps his own', async () => {
  const { seen } = world()
  await withEnv({ AI_LIVE_VOICE_MODEL: 'gpt-live-1', AI_LIVE_VOICE_NAME: 'Ash', CURTIS_VOICE_SESSION_MINUTES: '5' }, async () => {
    const data = await (await start()).json()
    assert.equal(seen.at(-1).body.model, 'openai/gpt-live-1')
    assert.equal(data.start.model, 'openai/gpt-live-1')
    assert.equal(data.start.audio.output.voice, 'ash')
    assert.equal(data.maxSeconds, 300)
  })
  await withEnv({ AI_LIVE_VOICE_NAME: 'darth', CURTIS_VOICE_SESSION_MINUTES: 'lots' }, async () => {
    const data = await (await start()).json()
    assert.equal(data.start.audio.output.voice, 'cedar')
    assert.equal(data.maxSeconds, 1200)
  })
})

test('the gateway failing: 502 with a plain message, never the gateway’s own words', async () => {
  world({ answer: () => new Response('upstream says: key vck_secret is over quota', { status: 429 }) })
  const res = await start()
  assert.equal(res.status, 502)
  const text = await res.text()
  assert.ok(!/vck_secret|quota/.test(text))
  assert.match(JSON.parse(text).error, /couldn’t pick up/)
})

test('today’s minutes: a conversation is cut to what’s left, and none starts with under a minute left', async () => {
  world()
  await withEnv({ CURTIS_VOICE_MINUTES_PER_DAY: '30' }, async () => {
    // 25 minutes used today.
    const t = { id: 'v-earlier', email: 'amber@crazyseal.com', startedAt: Date.now() - 31 * 60_000, maxSeconds: 1800, charged: 0 }
    const { ticket: after25 } = await session.chargeVoice(t, 25 * 60)
    const data = await (await start()).json()
    assert.equal(data.maxSeconds, 5 * 60, 'five minutes left today')
    // That start counted its first minute: 26 used. Three and a half more leaves half a minute.
    await session.chargeVoice(after25, 28.5 * 60)
    const res = await start()
    assert.equal(res.status, 429)
    const body = await res.json()
    assert.equal(body.code, 'person_day')
    assert.match(body.error, /today’s 30 minutes/)
  })
  // Someone else still can.
  globalThis.__cs.staffUserId = 'auth-ben'
  await withEnv({ CURTIS_VOICE_MINUTES_PER_DAY: '30' }, async () => assert.equal((await start()).status, 200))
})

test('everyone’s minutes for the day: when they’re used up, nobody starts', async () => {
  world()
  await withEnv({ CURTIS_VOICE_SITE_MINUTES_PER_DAY: '10' }, async () => {
    await session.chargeVoice({ id: 'v-ben', email: 'ben@crazyseal.com', startedAt: Date.now() - 11 * 60_000, maxSeconds: 1200, charged: 0 }, 10 * 60)
    const res = await start()
    assert.equal(res.status, 429)
    assert.equal((await res.json()).code, 'site_day')
  })
})

// ─── Minutes ───

test('minutes: only the owner’s signed ticket counts, each second once, held to the time that really passed', async () => {
  const { db } = world()
  const ticket = { id: 'v-1', email: 'amber@crazyseal.com', startedAt: Date.now() - 40_000, maxSeconds: 1200, charged: 0 }
  let signed = session.signVoiceTicket(ticket)
  const step = async (seconds) => {
    const data = await (await report({ session: signed, seconds })).json()
    signed = data.session
    return data.seconds
  }

  assert.equal(await step(30), 30)
  assert.equal(session.readVoiceTicket(signed, 'amber@crazyseal.com').charged, 30, 'the answer carries the new total')
  // The same or an older figure adds nothing.
  assert.equal(await step(25), 30)
  // More than could have passed is held to the time since it started (40 s, plus 5 for the clock).
  assert.equal(await step(100_000), 45)
  assert.equal((await session.voiceSecondsToday('amber@crazyseal.com')).person, 45)
  assert.equal((await session.voiceSecondsToday('amber@crazyseal.com')).site, 45)

  // A changed ticket, or someone else's, counts nothing.
  const forged = signed.replace(/^[^.]+/, Buffer.from(JSON.stringify({ ...ticket, charged: 99_999 })).toString('base64url'))
  assert.equal((await report({ session: forged, seconds: 60 })).status, 403)
  globalThis.__cs.staffUserId = 'auth-ben'
  assert.equal((await report({ session: signed, seconds: 60 })).status, 403)
  globalThis.__cs.staffUserId = 'auth-amber'
  assert.equal((await report({ session: signed, seconds: 60 }, { origin: 'https://evil.example' })).status, 403)

  // The last report goes in the audit log with the cost; the agent's own counts aren't touched.
  await report({ session: signed, seconds: 45, final: true, reason: 'idle' })
  const row = db.tables.agent_audit.at(-1)
  assert.equal(row.tool, 'voice')
  assert.match(row.detail, /^ended v-1: idle, 45 s, used 45 s$/)
  assert.equal(Number(row.cost_usd), 0.0375)
  assert.equal((await usageToday('curtis-live', 'amber@crazyseal.com')).costUsd, 0, 'voice minutes never lock the back office out')
})

test('a short conversation counts its first minute against the limits, but costs only the seconds it ran', async () => {
  const { db } = world()
  // As the start route makes it: the first minute already counted.
  const ticket = await session.openVoiceTicket({ id: 'v-short', email: 'amber@crazyseal.com', startedAt: Date.now() - 12_000, maxSeconds: 1200 })
  assert.equal(ticket.charged, 60)
  const data = await (await report({ session: session.signVoiceTicket(ticket), seconds: 10, final: true, reason: 'ended' })).json()
  assert.equal(data.seconds, 60, 'the limits still count the whole first minute')
  assert.equal((await session.voiceSecondsToday('amber@crazyseal.com')).person, 60)
  const row = db.tables.agent_audit.at(-1)
  assert.match(row.detail, /^ended v-short: ended, 60 s, used 10 s$/)
  assert.equal(Number(row.cost_usd), session.voiceCostUsd(10))
  assert.ok(Number(row.cost_usd) < 0.01)
})

test('a ticket is good only while its conversation could still be running (plus ten minutes)', () => {
  const t = { id: 'v-2', email: 'amber@crazyseal.com', startedAt: 1_000_000, maxSeconds: 600, charged: 60 }
  const signed = session.signVoiceTicket(t)
  assert.ok(session.readVoiceTicket(signed, 'AMBER@crazyseal.com', 1_000_000 + 1_199_000))
  assert.equal(session.readVoiceTicket(signed, 'amber@crazyseal.com', 1_000_000 + 1_201_000), null)
  assert.equal(session.readVoiceTicket('nonsense', 'amber@crazyseal.com'), null)
  assert.equal(session.readVoiceTicket(42, 'amber@crazyseal.com'), null)
})

// ─── Captions and hand-offs ───

test('captions: a speaker’s pieces join their turn while the gap is short; a late piece keeps timeline order', () => {
  let turns = []
  turns = voice.appendTranscriptDelta(turns, 'rep', 'I need a quote', 0, 900)
  turns = voice.appendTranscriptDelta(turns, 'curtis', 'mm', 1000, 1100)
  turns = voice.appendTranscriptDelta(turns, 'rep', ' for John', 1200, 1800)
  assert.deepEqual(turns.map((t) => [t.speaker, t.text]), [['rep', 'I need a quote for John'], ['curtis', 'mm']])
  turns = voice.appendTranscriptDelta(turns, 'rep', 'Gray, actually.', 6000, 6800)
  turns = voice.appendTranscriptDelta(turns, 'curtis', 'On it.', 4000, 4500)
  assert.deepEqual(turns.map((t) => t.text), ['I need a quote for John', 'mm', 'On it.', 'Gray, actually.'])
  assert.equal(voice.appendTranscriptDelta(turns, 'rep', '', 7000, 7100), turns)
})

test('a hand-off carries only what was said since the last one, even from a turn that kept growing', () => {
  let turns = voice.appendTranscriptDelta([], 'rep', 'Quote for John Smith,', 0, 1000)
  turns = voice.appendTranscriptDelta(turns, 'curtis', 'On it.', 1100, 1500)
  const first = voice.spokenSince(turns, {})
  assert.equal(first.rep, 'Quote for John Smith,')
  assert.deepEqual(first.curtis, ['On it.'])
  assert.equal(first.repFromMs, 0)
  // He keeps talking within the same turn; then says something new.
  turns = voice.appendTranscriptDelta(turns, 'rep', ' twelve hundred square feet, white.', 1050, 2500)
  turns = voice.appendTranscriptDelta(turns, 'curtis', 'Got it.', 3000, 3300)
  const second = voice.spokenSince(turns, first.handed)
  assert.equal(second.rep, 'twelve hundred square feet, white.')
  assert.deepEqual(second.curtis, ['Got it.'])
  // The new words continue a turn begun at 0 ms: they count from there (a "yes" mid-sentence is as old as the sentence).
  assert.equal(second.repFromMs, 0)
  // Nothing new: nothing to send (old words are never sent again).
  const third = voice.spokenSince(turns, second.handed)
  assert.equal(third.rep, '')
  assert.equal(third.repFromMs, null)
  turns = voice.appendTranscriptDelta(turns, 'rep', 'Yes, send it.', 9000, 9600)
  assert.equal(voice.spokenSince(turns, second.handed).repFromMs, 9000)
  assert.equal(voice.clock(0), '0:00')
  assert.equal(voice.clock(1199), '19:59')
})

test('his instructions follow the role: no quotes or leads offered to someone who can’t', () => {
  const text = buildVoiceInstructions({ firstName: 'Kim', role: 'Support', today: 'Thursday, December 10, 2026', board: ['Nothing on the work board yet.'], maxMinutes: 20, canQuotes: false, canLeads: false })
  assert.match(text, /talking out loud with Kim \(Support\)/)
  assert.ok(!/build, price, save and send quotes/.test(text))
  assert.ok(!/add new leads/.test(text))
  assert.match(text, /log calls and notes about anything/)
  assert.match(text, /Today is Thursday, December 10, 2026\./)
})

test('an old ticket sent again counts nothing: the conversation’s own mark holds what was counted', async () => {
  world()
  const t = await session.openVoiceTicket({ id: 'v-3', email: 'amber@crazyseal.com', startedAt: Date.now() - 300_000, maxSeconds: 1200 })
  assert.equal(t.charged, 60)
  const first = session.signVoiceTicket(t)
  const a = await (await report({ session: first, seconds: 200 })).json()
  assert.equal(a.seconds, 200)
  // The first ticket again, claiming the same 200 s, or more: only what's new beyond 200 counts.
  assert.equal((await (await report({ session: first, seconds: 200 })).json()).seconds, 200)
  assert.equal((await (await report({ session: first, seconds: 250 })).json()).seconds, 250)
  assert.equal((await session.voiceSecondsToday('amber@crazyseal.com')).person, 250)
})
