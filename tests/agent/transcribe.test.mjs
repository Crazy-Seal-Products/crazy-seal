// Dictation's server side: a recording in, its words out, through the AI Gateway's transcription
// models (mocked at fetch). Staff only, from this site, audio only, size and rate limits.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup } from '../helpers.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'publishable'
process.env.SUPABASE_SECRET_KEY ||= 'test-secret-key'
for (const k of ['VERCEL', 'VERCEL_OIDC_TOKEN', 'AI_TRANSCRIBE_MODEL', 'AI_TRANSCRIBE_FALLBACK_MODEL']) delete process.env[k]
process.env.AI_GATEWAY_API_KEY = 'gw-key'

const { POST: transcribeRoute } = await import('@/app/api/admin/curtis/transcribe/route')
const { audioType, DEFAULT_TRANSCRIBE_MODEL, DEFAULT_TRANSCRIBE_FALLBACK, GATEWAY_TRANSCRIBE_URL, MAX_AUDIO_BYTES } = await import('@/lib/ai/transcribe')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')

function world({ answer = () => Response.json({ text: ' The total on quote 1042 is wrong. ', durationInSeconds: 3 }) } = {}) {
  let calls = 0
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
      if (url === GATEWAY_TRANSCRIBE_URL) {
        const headers = Object.fromEntries(new Headers(init.headers))
        seen.push({ headers, body: JSON.parse(init.body) })
        return answer(headers['ai-model-id'], ++calls)
      }
    },
  })
  globalThis.__cs.staffUserId = 'auth-amber'
  return { seen }
}

/** A POST of raw audio bytes, as the browser sends a recording. */
function audioRequest(bytes, { type = 'audio/webm;codecs=opus', origin = 'https://crazyseal.com' } = {}) {
  const url = 'https://crazyseal.com/api/admin/curtis/transcribe/'
  const body = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes).fill(7)
  const headers = new Headers({ 'content-type': type, 'x-forwarded-for': '203.0.113.9', 'content-length': String(body.byteLength) })
  if (origin) headers.set('origin', origin)
  const req = new Request(url, { method: 'POST', headers, body })
  return Object.assign(req, { nextUrl: new URL(url), cookies: { get: () => undefined, has: () => false } })
}

test('a recording comes back as its words; the gateway is asked the way the AI SDK asks it', async () => {
  const { seen } = world()
  const res = await transcribeRoute(audioRequest(4000))
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { text: 'The total on quote 1042 is wrong.' })
  assert.equal(res.headers.get('cache-control'), 'no-store')
  assert.equal(seen.length, 1)
  const { headers, body } = seen[0]
  assert.equal(headers.authorization, 'Bearer gw-key')
  assert.equal(headers['ai-model-id'], DEFAULT_TRANSCRIBE_MODEL)
  assert.equal(headers['ai-gateway-protocol-version'], '0.0.1')
  assert.equal(headers['ai-transcription-model-specification-version'], '3')
  assert.equal(headers['ai-gateway-auth-method'], 'api-key')
  assert.equal(body.mediaType, 'audio/webm', 'the codecs part is dropped')
  assert.equal(Buffer.from(body.audio, 'base64').byteLength, 4000, 'the recording, in base64')
})

test('only signed-in staff, from this site, sending audio of a sensible size', async () => {
  world()
  assert.equal((await transcribeRoute(audioRequest(4000, { origin: 'https://evil.example' }))).status, 403)
  assert.equal((await transcribeRoute(audioRequest(4000, { type: 'text/html' }))).status, 415)
  assert.equal((await transcribeRoute(audioRequest(4000, { type: 'image/png' }))).status, 415)
  assert.equal((await transcribeRoute(audioRequest(MAX_AUDIO_BYTES + 1))).status, 413)
  const tiny = await transcribeRoute(audioRequest(50))
  assert.deepEqual(await tiny.json(), { text: '' }, 'a tap on and off: nothing to send')
  globalThis.__cs.staffUserId = null
  assert.equal((await transcribeRoute(audioRequest(4000))).status, 401)
})

test('Safari’s MP4 and Firefox’s Ogg are read; the type names browsers use are tidied', () => {
  assert.equal(audioType('audio/mp4'), 'audio/mp4')
  assert.equal(audioType('audio/x-m4a'), 'audio/mp4')
  assert.equal(audioType('audio/ogg; codecs=opus'), 'audio/ogg')
  assert.equal(audioType('video/webm;codecs=opus'), 'audio/webm', 'some browsers label an audio-only WebM as video')
  assert.equal(audioType('AUDIO/WAV'), 'audio/wav')
  assert.equal(audioType(''), null)
  assert.equal(audioType(null), null)
  assert.equal(audioType('application/octet-stream'), null)
})

test('one person’s dictation is limited (20 in ten minutes)', async () => {
  world()
  for (let i = 0; i < 20; i++) assert.equal((await transcribeRoute(audioRequest(4000))).status, 200)
  const res = await transcribeRoute(audioRequest(4000))
  assert.equal(res.status, 429)
  assert.match((await res.json()).error, /a lot of dictation/)
})

test('the gateway failing or missing: a plain message, never the provider’s error', async () => {
  world({ answer: () => new Response(JSON.stringify({ error: { message: 'Unsupported audio format' } }), { status: 400 }) })
  const failed = await transcribeRoute(audioRequest(4000))
  assert.equal(failed.status, 502)
  assert.doesNotMatch((await failed.json()).error, /Unsupported/)

  world()
  delete process.env.AI_GATEWAY_API_KEY
  try {
    const res = await transcribeRoute(audioRequest(4000))
    assert.equal(res.status, 503)
    assert.match((await res.json()).error, /isn’t set up/)
  } finally {
    process.env.AI_GATEWAY_API_KEY = 'gw-key'
  }
})

test('the cheaper model first; when it fails, the fallback writes it down (once)', async () => {
  assert.equal(DEFAULT_TRANSCRIBE_MODEL, 'microsoft/mai-transcribe-2.5')
  assert.equal(DEFAULT_TRANSCRIBE_FALLBACK, 'openai/gpt-transcribe')
  const { seen } = world({
    answer: (model) =>
      model === DEFAULT_TRANSCRIBE_MODEL
        ? new Response(JSON.stringify({ error: { message: 'Bad Request' } }), { status: 400 })
        : Response.json({ text: 'Written down by the fallback.' }),
  })
  const res = await transcribeRoute(audioRequest(4000))
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { text: 'Written down by the fallback.' })
  assert.deepEqual(seen.map((c) => c.headers['ai-model-id']), [DEFAULT_TRANSCRIBE_MODEL, DEFAULT_TRANSCRIBE_FALLBACK])
  assert.equal(seen[1].body.audio, seen[0].body.audio, 'the same recording')
})

test('with the fallback turned off, one failure is the answer', async () => {
  process.env.AI_TRANSCRIBE_FALLBACK_MODEL = 'none'
  try {
    const { seen } = world({ answer: () => new Response('{}', { status: 500 }) })
    assert.equal((await transcribeRoute(audioRequest(4000, { type: 'audio/wav' }))).status, 502)
    assert.equal(seen.length, 1)
    assert.equal(seen[0].body.mediaType, 'audio/wav')
  } finally {
    delete process.env.AI_TRANSCRIBE_FALLBACK_MODEL
  }
})
