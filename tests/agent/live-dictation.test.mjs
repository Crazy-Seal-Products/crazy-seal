// Live dictation: the pass route (staff only, from this site, limited, the gateway key kept on the
// server) and the client's pure parts (what the words on screen are, when hands-free hands a
// thought over, the silent-microphone check), plus the connection's messages with a fake socket.
// The gateway is mocked at fetch; nothing here reaches it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup } from '../helpers.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'publishable'
process.env.SUPABASE_SECRET_KEY ||= 'test-secret-key'
for (const k of ['VERCEL', 'VERCEL_OIDC_TOKEN', 'VERCEL_OIDC_TOKEN_FILE', 'AI_LIVE_DICTATION', 'AI_LIVE_DICTATION_MODEL']) delete process.env[k]
process.env.AI_GATEWAY_API_KEY = 'gw-key'

const { POST: liveTokenRoute, maxDuration } = await import('@/app/api/admin/curtis/live-token/route')
const live = await import('@/lib/voice/live-dictation')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')

const CLIENT_SECRETS = 'https://ai-gateway.vercel.sh/v1/realtime/client-secrets'

function world({ answer = () => Response.json({ token: 'vcst_one_use', expiresAt: 1_900_000_000 }) } = {}) {
  resetLocalRateLimits()
  clearAdminCache()
  const seen = []
  setup({
    tables: {
      staff: [{ id: 's1', auth_user_id: 'auth-amber', name: 'Amber Zep', email: 'amber@crazyseal.com', role: 'sales_rep', is_active: true }],
      admin_role_permissions: [],
      rate_limits: [],
    },
    fetch: async (url, init) => {
      if (url === CLIENT_SECRETS) {
        seen.push({ method: init.method, headers: Object.fromEntries(new Headers(init.headers)), body: JSON.parse(init.body), signal: init.signal })
        return answer()
      }
    },
  })
  globalThis.__cs.staffUserId = 'auth-amber'
  return { seen }
}

function tokenRequest({ origin = 'https://crazyseal.com' } = {}) {
  const url = 'https://crazyseal.com/api/admin/curtis/live-token/'
  const headers = new Headers({ 'x-forwarded-for': '203.0.113.9' })
  if (origin) headers.set('origin', origin)
  const req = new Request(url, { method: 'POST', headers })
  return Object.assign(req, { nextUrl: new URL(url), cookies: { get: () => undefined, has: () => false } })
}

function setEnv(vars) {
  for (const [k, v] of Object.entries(vars)) {
    if (v == null) delete process.env[k]
    else process.env[k] = v
  }
}

async function withEnv(vars, fn) {
  const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]))
  setEnv(vars)
  try {
    return await fn()
  } finally {
    setEnv(before)
  }
}

// ---------------------------------------------------------------------------------------------
// The pass route

test('a signed-in staff member gets a single-use pass for the live model; the gateway is asked with the key', async () => {
  const { seen } = world()
  const res = await liveTokenRoute(tokenRequest())
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { token: 'vcst_one_use', model: 'microsoft/mai-transcribe-2-streaming', expiresAt: 1_900_000_000 })
  assert.equal(res.headers.get('cache-control'), 'no-store')
  assert.equal(seen.length, 1)
  assert.equal(seen[0].method, 'POST')
  assert.deepEqual(seen[0].body, { model: 'microsoft/mai-transcribe-2-streaming', routeKind: 'transcription' })
  assert.equal(seen[0].headers.authorization, 'Bearer gw-key')
  assert.equal(seen[0].headers['ai-gateway-auth-method'], 'api-key')
  assert.ok(seen[0].signal, 'the gateway call has a time limit')
  assert.equal(maxDuration, 15)
})

test('the model can be changed without code', async () => {
  await withEnv({ AI_LIVE_DICTATION_MODEL: 'spacexai/grok-stt' }, async () => {
    const { seen } = world()
    const res = await liveTokenRoute(tokenRequest())
    assert.equal((await res.json()).model, 'spacexai/grok-stt')
    assert.equal(seen[0].body.model, 'spacexai/grok-stt')
  })
})

test('signed out: 401; another site: 403; neither reaches the gateway', async () => {
  const { seen } = world()
  const cross = await liveTokenRoute(tokenRequest({ origin: 'https://evil.example' }))
  assert.equal(cross.status, 403)
  assert.match((await cross.json()).error, /did not come from crazyseal\.com/)
  globalThis.__cs.staffUserId = null
  const out = await liveTokenRoute(tokenRequest())
  assert.equal(out.status, 401)
  assert.equal((await out.json()).error, 'Your session ended. Sign in again.')
  assert.equal(out.headers.get('cache-control'), 'no-store')
  assert.equal(seen.length, 0)
})

test('switched off, or no gateway credential: 503 with a code the page can fall back on', async () => {
  await withEnv({ AI_LIVE_DICTATION: 'off' }, async () => {
    const { seen } = world()
    const res = await liveTokenRoute(tokenRequest())
    assert.equal(res.status, 503)
    assert.equal((await res.json()).code, 'off')
    assert.equal(seen.length, 0)
  })
  await withEnv({ AI_GATEWAY_API_KEY: null }, async () => {
    const { seen } = world()
    const res = await liveTokenRoute(tokenRequest())
    assert.equal(res.status, 503)
    const body = await res.json()
    assert.equal(body.code, 'not_configured')
    assert.match(body.error, /isn’t set up/)
    assert.equal(seen.length, 0)
  })
})

test('on Vercel without a key, the deployment’s OIDC token is used, marked as OIDC', async () => {
  const jwt = ['e30', Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url'), 'sig'].join('.')
  await withEnv({ AI_GATEWAY_API_KEY: null, VERCEL: '1', VERCEL_OIDC_TOKEN: jwt }, async () => {
    const { seen } = world()
    const res = await liveTokenRoute(tokenRequest())
    assert.equal(res.status, 200)
    assert.equal(seen[0].headers.authorization, `Bearer ${jwt}`)
    assert.equal(seen[0].headers['ai-gateway-auth-method'], 'oidc')
  })
})

test('the gateway failing: 502 with a plain message, never the gateway’s own words or the key', async () => {
  const errors = []
  const original = console.error
  console.error = (...a) => errors.push(a.join(' '))
  try {
    world({ answer: () => new Response(JSON.stringify({ error: { message: 'model spacexai/x is not enabled for team abc' } }), { status: 400 }) })
    const refused = await liveTokenRoute(tokenRequest())
    assert.equal(refused.status, 502)
    const text = JSON.stringify(await refused.json())
    assert.doesNotMatch(text, /not enabled|team abc|gw-key/)
    assert.match(text, /couldn’t start/)
    assert.ok(errors.some((e) => /not enabled/.test(e)), 'the detail is in the server log')

    world({ answer: () => Response.json({ nope: true }) })
    assert.equal((await liveTokenRoute(tokenRequest())).status, 502, 'an answer without a pass')

    world({ answer: () => Promise.reject(new DOMException('The operation timed out.', 'TimeoutError')) })
    const timedOut = await liveTokenRoute(tokenRequest())
    assert.equal(timedOut.status, 502)
    assert.equal(timedOut.headers.get('cache-control'), 'no-store')
  } finally {
    console.error = original
  }
})

test('one person: 30 passes in ten minutes, then 429 rate_limited', async () => {
  const { seen } = world()
  for (let i = 0; i < 30; i++) assert.equal((await liveTokenRoute(tokenRequest())).status, 200)
  const res = await liveTokenRoute(tokenRequest())
  assert.equal(res.status, 429)
  const body = await res.json()
  assert.equal(body.code, 'rate_limited')
  assert.match(body.error, /a lot of dictation/)
  assert.equal(seen.length, 30, 'the 31st never reaches the gateway')
})

// ---------------------------------------------------------------------------------------------
// The words on screen

test('assembleDictation: settled pieces and the one in progress read as one stream', () => {
  assert.equal(live.assembleDictation(['I want to', 'talk about money.'], 'and my'), 'I want to talk about money. and my')
  assert.equal(live.assembleDictation(['  Hello   there ', ''], '   '), 'Hello there')
  assert.equal(live.assembleDictation([], ''), '')
})

/** The gateway's messages, as recorded from microsoft/mai-transcribe-2-streaming on 2026-12-10. */
const RECORDED = [
  { type: 'stream-start' },
  { type: 'transcript-partial', text: 'Can you look up order 7200?' },
  { type: 'transcript-delta', delta: 'Can you' },
  { type: 'transcript-partial', text: ' look up order 7260?' },
  { type: 'transcript-delta', delta: ' look up' },
  { type: 'transcript-partial', text: ' order 7260?' },
  { type: 'transcript-delta', delta: ' order' },
  { type: 'transcript-partial', text: ' 7216' },
  { type: 'transcript-delta', delta: ' 7216' },
  { type: 'transcript-partial', text: ' for Dana Lopez? She says the elast' },
  { type: 'transcript-delta', delta: ' for Dana Lopez? She says the elast' },
  { type: 'transcript-partial', text: 'omeric roof coating arrived damaged.' },
  { type: 'transcript-delta', delta: 'omer' },
  { type: 'transcript-partial', text: 'ic roof coating arrived damaged.' },
  { type: 'transcript-delta', delta: 'ic roof coating arrived damaged.' },
  { type: 'transcript-final', text: 'Can you look up order 7216 for Dana Lopez? She says the elastomeric roof coating arrived damaged.' },
  { type: 'finish', text: 'Can you look up order 7216 for Dana Lopez? She says the elastomeric roof coating arrived damaged.' },
]

test('settled words and the tail after them make the live text, with no word shown twice and none split', () => {
  let t = live.EMPTY_TRANSCRIPT
  const shown = []
  for (const part of RECORDED) {
    t = live.applyStreamPart(t, part)
    shown.push(live.liveText(t))
  }
  assert.equal(shown[1], 'Can you look up order 7200?')
  assert.equal(shown[2], 'Can you look up order 7200?', 'a delta moves words from the tail to settled without showing them twice')
  assert.equal(shown[3], 'Can you look up order 7260?')
  assert.equal(shown[12], 'Can you look up order 7216 for Dana Lopez? She says the elastomeric roof coating arrived damaged.', '"elast" + "omer" + "ic": one word')
  for (const s of shown) assert.doesNotMatch(s, /(\b\w+\b) \1\b/, `no word repeated: ${s}`)
  assert.equal(t.segments.length, 1, 'the final replaced the deltas')
  assert.equal(t.finished, RECORDED.at(-1).text)
})

test('a delta that differs from the tail it settles (a correction) takes off as many words', () => {
  assert.equal(live.withoutSettledFront(' Pro Hub as a contractor', ' Prohub'), ' Hub as a contractor')
  assert.equal(live.withoutSettledFront(' as a contractor, the', ' as a'), ' contractor, the')
  assert.equal(live.withoutSettledFront('omeric roof', 'omer'), 'ic roof')
  assert.equal(live.withoutSettledFront('', ' anything'), '')
  assert.equal(live.withoutSettledFront(' keep', ''), ' keep')
})

test('stream parts: junk and binary are ignored, errors are read', () => {
  assert.equal(live.readStreamPart('not json'), null)
  assert.equal(live.readStreamPart(new ArrayBuffer(4)), null)
  assert.equal(live.readStreamPart('{"no":"type"}'), null)
  assert.deepEqual(live.readStreamPart('{"type":"transcript-partial","text":"hi"}'), { type: 'transcript-partial', text: 'hi' })
  const t = live.applyStreamPart(live.EMPTY_TRANSCRIPT, { type: 'error', error: { name: 'X', message: 'quota exceeded' } })
  assert.equal(t.error, 'quota exceeded')
  assert.equal(live.applyStreamPart(live.EMPTY_TRANSCRIPT, { type: 'something-new' }), live.EMPTY_TRANSCRIPT)
})

// ---------------------------------------------------------------------------------------------
// Hands-free

/** Feeds parts at given times through handsFreeStep, ticking every 200 ms as the hook does. */
function runHandsFree(timeline, until) {
  let s = { transcript: live.EMPTY_TRANSCRIPT, shown: '', quietSince: 0 }
  const said = []
  let i = 0
  for (let now = 0; now <= until; now += 50) {
    while (i < timeline.length && timeline[i][0] <= now) {
      s = { ...s, transcript: live.applyStreamPart(s.transcript, timeline[i][1]) }
      i++
      const r = live.handsFreeStep(s, now)
      s = r.state
      if (r.utterance) said.push([now, r.utterance])
    }
    if (now % 200 === 0) {
      const r = live.handsFreeStep(s, now)
      s = r.state
      if (r.utterance) said.push([now, r.utterance])
    }
  }
  return { said, state: s }
}

// Two sentences with a pause, as the gateway sent them (times rounded, from the live check).
const TWO_SENTENCES = [
  [600, { type: 'transcript-partial', text: 'When I open the Pro Hub' }],
  [2500, { type: 'transcript-delta', delta: 'When I open' }],
  [2500, { type: 'transcript-partial', text: ' the Pro Hub as a contractor, the warranty' }],
  [4000, { type: 'transcript-partial', text: ' the Pro Hub as a contractor, the warranty certificate shows the wrong install date.' }],
  [6000, { type: 'transcript-delta', delta: ' the Pro Hub as a contractor, the warranty certificate shows the wrong' }],
  [6000, { type: 'transcript-partial', text: ' install date.' }],
  [7000, { type: 'transcript-delta', delta: ' install date.' }],
  [7000, { type: 'transcript-partial', text: '' }],
  [7300, { type: 'transcript-partial', text: '' }],
  [7600, { type: 'transcript-partial', text: '' }],
  [9500, { type: 'transcript-partial', text: ' The discount code SPRING25' }],
  [11500, { type: 'transcript-delta', delta: ' The discount code SPRING25' }],
  [11500, { type: 'transcript-partial', text: ' isn’t applying at checkout.' }],
  [13000, { type: 'transcript-delta', delta: ' isn’t applying at checkout.' }],
  [13000, { type: 'transcript-partial', text: '' }],
]

test('hands-free: a settled thought followed by a pause is handed over once, and leaves the screen', () => {
  const { said, state } = runHandsFree(TWO_SENTENCES, 16000)
  assert.deepEqual(said.map(([, u]) => u), [
    'When I open the Pro Hub as a contractor, the warranty certificate shows the wrong install date.',
    'The discount code SPRING25 isn’t applying at checkout.',
  ])
  // The screen stopped changing at 4.0 s (settling words isn't a change); all of it settled at 7.0 s,
  // and the gateway's empty partial 0.3 s later confirms nothing is in progress.
  assert.equal(said[0][0], 7300)
  // The last change on screen at 11.5 s; settled at 13.0 s; nothing in progress for 0.3 s, at the next tick.
  assert.equal(said[1][0], 13400)
  assert.equal(live.liveText(state.transcript), '')
})

test('hands-free: nothing is handed over while words are still in progress or changing', () => {
  const talking = [
    [0, { type: 'transcript-delta', delta: 'Add a note' }],
    [0, { type: 'transcript-partial', text: ' to the' }],
  ]
  assert.deepEqual(runHandsFree(talking, 5000).said, [], 'a tail still in progress holds it back')
  const correcting = [
    [0, { type: 'transcript-delta', delta: 'Call Dana' }],
    [600, { type: 'transcript-partial', text: ' tomorrow' }],
    [800, { type: 'transcript-partial', text: '' }],
    [800, { type: 'transcript-delta', delta: ' tomorrow' }],
  ]
  const { said } = runHandsFree(correcting, 4000)
  assert.deepEqual(said, [[2000, 'Call Dana tomorrow']], '1.2 s after the last change, not after the first words')
})

test('hands-free: the final at the end repeats what was handed over; only the rest is left', () => {
  const { state } = runHandsFree(TWO_SENTENCES.slice(0, 11), 10000)
  let t = live.applyStreamPart(state.transcript, { type: 'transcript-delta', delta: ' The discount code SPRING25 isn’t applying' })
  t = live.applyStreamPart(t, { type: 'transcript-final', text: 'When I open the Pro Hub as a contractor, the warranty certificate shows the wrong install date. The discount code SPRING25 isn’t applying' })
  assert.equal(live.liveText(t), 'The discount code SPRING25 isn’t applying')
})

// ---------------------------------------------------------------------------------------------
// The silent microphone

test('only a dead-flat input for three seconds counts as a silent microphone', () => {
  const chunk = (v) => new Int16Array(1600).fill(v)
  let w = live.NEW_SILENCE_WATCH
  for (let i = 0; i < 29; i++) w = live.watchSilence(w, chunk(0))
  assert.equal(w.verdict, 'listening', '2.9 s: not yet')
  w = live.watchSilence(w, chunk(0))
  assert.equal(w.verdict, 'silent')

  let quietRoom = live.NEW_SILENCE_WATCH
  for (let i = 0; i < 30; i++) quietRoom = live.watchSilence(quietRoom, chunk(i % 2 ? 6 : -4))
  assert.equal(quietRoom.verdict, 'sound', 'a quiet room still hisses')
  assert.equal(live.watchSilence({ samples: 0, peak: 0, verdict: 'sound' }, chunk(0)).verdict, 'sound', 'decided once')
  assert.equal(live.peakOf(Int16Array.from([3, -900, 12])), 900)

  assert.match(live.silentMicrophoneMessage('BlackHole 2ch (Virtual)'), /^Your microphone \(BlackHole 2ch \(Virtual\)\) is sending only silence/)
  assert.match(live.silentMicrophoneMessage(''), /^Your microphone is sending only silence/)
})

// ---------------------------------------------------------------------------------------------
// The connection, with a fake socket

class FakeSocket {
  static last = null
  constructor(url, protocols) {
    this.url = url
    this.protocols = protocols
    this.readyState = 0
    this.sent = []
    this.binaryType = 'blob'
    FakeSocket.last = this
  }
  send(data) {
    this.sent.push(typeof data === 'string' ? JSON.parse(data) : data.byteLength)
  }
  close() {
    this.readyState = 3
  }
  // The gateway's side:
  accept() {
    this.readyState = 1
    this.onopen?.({})
  }
  say(part) {
    this.onmessage?.({ data: JSON.stringify(part) })
  }
  drop() {
    this.readyState = 3
    this.onclose?.({ code: 1006 })
  }
}

const passFetch = (body = { token: 'vcst_abc', model: 'microsoft/mai-transcribe-2-streaming' }, status = 200) => {
  const calls = []
  const f = async (url, init) => {
    calls.push({ url, method: init?.method })
    return Response.json(body, { status })
  }
  return Object.assign(f, { calls })
}

const quiet = (fn) => async () => {
  const warn = console.warn
  console.warn = () => {}
  try {
    await fn()
  } finally {
    console.warn = warn
  }
}

test('the connection: pass from the route, socket and subprotocols, held audio, start, audio-done, finish', quiet(async () => {
  const fetch = passFetch()
  const changes = []
  const t = new live.LiveTranscriber({ fetch, WebSocket: FakeSocket, onChange: (x) => changes.push(live.liveText(x)) })
  t.send(new Int16Array(1600).buffer) // said before the connection opened
  await t.connect()
  assert.deepEqual(fetch.calls, [{ url: '/api/admin/curtis/live-token/', method: 'POST' }])
  const ws = FakeSocket.last
  assert.equal(ws.url, 'wss://ai-gateway.vercel.sh/v4/ai/transcription-model?ai-model-id=microsoft%2Fmai-transcribe-2-streaming')
  assert.deepEqual(ws.protocols, ['ai-gateway-transcription.v1', 'ai-gateway-auth.vcst_abc'])
  t.send(new Int16Array(1600).buffer)
  assert.deepEqual(ws.sent, [], 'held until the socket opens')
  ws.accept()
  assert.equal(ws.binaryType, 'arraybuffer')
  assert.deepEqual(ws.sent, [{ type: 'transcription-stream.start', inputAudioFormat: { type: 'audio/pcm', rate: 16000 } }, 3200, 3200])
  t.send(new Int16Array(1600).buffer)
  assert.equal(ws.sent.at(-1), 3200, 'sent straight away once open')
  ws.say({ type: 'transcript-partial', text: 'Quote 1042' })
  ws.say({ type: 'transcript-delta', delta: 'Quote 1042' })
  ws.say({ type: 'transcript-partial', text: ' is wrong.' })
  assert.deepEqual(changes, ['Quote 1042', 'Quote 1042', 'Quote 1042 is wrong.'])
  const finishing = t.finish()
  assert.deepEqual(ws.sent.at(-1), { type: 'transcription-stream.audio-done' })
  t.send(new Int16Array(1600).buffer)
  assert.deepEqual(ws.sent.at(-1), { type: 'transcription-stream.audio-done' }, 'nothing sent after the person stopped')
  ws.say({ type: 'transcript-delta', delta: ' is wrong.' })
  ws.say({ type: 'transcript-final', text: 'Quote 1042 is wrong.' })
  ws.say({ type: 'finish', text: 'Quote 1042 is wrong.' })
  const result = await finishing
  assert.deepEqual(result, { ok: true, text: 'Quote 1042 is wrong.', rest: 'Quote 1042 is wrong.', seconds: 0.3, model: 'microsoft/mai-transcribe-2-streaming' })
  assert.equal(ws.readyState, 3, 'closed')
}))

test('stopping before the connection opened still sends what was said, then audio-done', quiet(async () => {
  const t = new live.LiveTranscriber({ fetch: passFetch(), WebSocket: FakeSocket })
  t.send(new Int16Array(1600).buffer)
  const connecting = t.connect()
  const finishing = t.finish()
  await connecting
  const ws = FakeSocket.last
  ws.accept()
  assert.deepEqual(ws.sent, [{ type: 'transcription-stream.start', inputAudioFormat: { type: 'audio/pcm', rate: 16000 } }, 3200, { type: 'transcription-stream.audio-done' }])
  ws.say({ type: 'transcript-final', text: 'Yes.' })
  ws.say({ type: 'finish', text: 'Yes.' })
  assert.equal((await finishing).text, 'Yes.')
}))

test('failures: the route’s message, a dropped connection, a gateway error; each reported once', quiet(async () => {
  const failed = []
  const refused = new live.LiveTranscriber({ fetch: passFetch({ error: 'Live dictation is switched off.', code: 'off' }, 503), WebSocket: FakeSocket, onFail: (m) => failed.push(m) })
  await refused.connect()
  assert.deepEqual(failed, ['Live dictation is switched off.'])

  failed.length = 0
  const dropped = new live.LiveTranscriber({ fetch: passFetch(), WebSocket: FakeSocket, onFail: (m) => failed.push(m) })
  await dropped.connect()
  FakeSocket.last.accept()
  FakeSocket.last.onerror?.({})
  FakeSocket.last.drop()
  assert.deepEqual(failed, [live.LIVE_FAILED])

  failed.length = 0
  const errored = new live.LiveTranscriber({ fetch: passFetch(), WebSocket: FakeSocket, onFail: (m) => failed.push(m) })
  await errored.connect()
  FakeSocket.last.accept()
  FakeSocket.last.say({ type: 'error', error: { message: 'insufficient credits' } })
  assert.deepEqual(failed, [live.LIVE_FAILED], 'the gateway’s words stay in the log')
  const after = await errored.finish()
  assert.equal(after.ok, false)

  failed.length = 0
  const offline = new live.LiveTranscriber({ fetch: async () => { throw new TypeError('Failed to fetch') }, WebSocket: FakeSocket, onFail: (m) => failed.push(m) })
  await offline.connect()
  assert.match(failed[0], /couldn’t reach the server/)
}))

test('cancelling while it waits for the last words returns at once and closes', quiet(async () => {
  const t = new live.LiveTranscriber({ fetch: passFetch(), WebSocket: FakeSocket, finishWaitMs: 60_000 })
  await t.connect()
  FakeSocket.last.accept()
  t.send(new Int16Array(1600).buffer)
  const finishing = t.finish()
  t.abort()
  const result = await finishing
  assert.equal(result.text, '')
  assert.equal(FakeSocket.last.readyState, 3)
}))

// ---------------------------------------------------------------------------------------------
// The capture worklet, run as the browser runs it

/**
 * Runs the worklet's own source with what the audio thread gives it (sampleRate, the processor
 * base class, registerProcessor) and a port that transfers each buffer the way postMessage does,
 * leaving the worklet's copy detached at length 0.
 */
function captureProcessor(rate = 48_000) {
  const posted = []
  let Processor = null
  class AudioWorkletProcessor {
    constructor() {
      this.port = { postMessage: (buffer, transfer) => posted.push(new Int16Array(structuredClone(buffer, { transfer }))) }
    }
  }
  new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', live.CAPTURE_WORKLET)(
    AudioWorkletProcessor,
    (name, cls) => {
      assert.equal(name, live.CAPTURE_PROCESSOR)
      Processor = cls
    },
    rate,
  )
  return { processor: new Processor(), posted }
}

test('the capture worklet keeps sending 100 ms pieces after the first (each post empties its buffer)', () => {
  const { processor, posted } = captureProcessor(48_000)
  // One second of a 440 Hz tone at 48 kHz, in the 128-sample blocks the audio thread delivers.
  const block = 128
  for (let start = 0; start < 48_000; start += block) {
    const samples = new Float32Array(block)
    for (let i = 0; i < block; i++) samples[i] = 0.5 * Math.sin((2 * Math.PI * 440 * (start + i)) / 48_000)
    assert.equal(processor.process([[samples]]), true)
  }
  // A second of audio is ten pieces (the last may still be filling), each full and not silent.
  assert.ok(posted.length >= 9, `only ${posted.length} piece(s) were posted`)
  for (const piece of posted) {
    assert.equal(piece.length, live.LIVE_CHUNK_SAMPLES)
    assert.ok(Math.max(...piece.map(Math.abs)) > 10_000, 'a piece came out silent')
  }
})

test('the capture worklet resamples a 44.1 kHz microphone to the same 16 kHz pieces', () => {
  const { processor, posted } = captureProcessor(44_100)
  for (let start = 0; start < 44_100; start += 128) processor.process([[new Float32Array(128).fill(0.25)]])
  assert.ok(posted.length >= 9)
  // The very first sample eases in from silence; every one after it is the steady level.
  const level = Math.round(0.25 * 0x7fff)
  assert.ok(posted.every((p, n) => p.length === live.LIVE_CHUNK_SAMPLES && p.every((v, i) => (n === 0 && i === 0) || Math.abs(v - level) <= 1)))
})
