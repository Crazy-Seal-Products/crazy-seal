// The Curtis panel's chat memory (a chat left unused starts fresh) and dictation's pure parts.
import test from 'node:test'
import assert from 'node:assert/strict'

const { FRESH_AFTER_MS, readChat, saveChat, isFresh } = await import('@/components/curtis/chat-store')
const { pickAudioType, canRecordAudio, withDictation, formatElapsed, microphoneError, AUDIO_TYPES, encodeWav, mixToMono, WAV_RATE } = await import('@/components/curtis/dictation')

function memory() {
  const m = new Map()
  return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }
}

test('a chat used recently comes back; one unused for two hours starts fresh and is forgotten', () => {
  assert.equal(FRESH_AFTER_MS, 2 * 60 * 60 * 1000)
  const s = memory()
  const t0 = Date.UTC(2026, 11, 10, 9, 0, 0)
  saveChat(s, 'amber@crazyseal.com', 'chat-1', t0)
  assert.deepEqual(readChat(s, 'amber@crazyseal.com', t0 + FRESH_AFTER_MS - 1), { id: 'chat-1', at: t0 })
  assert.equal(readChat(s, 'amber@crazyseal.com', t0 + FRESH_AFTER_MS), null)
  assert.equal(s.m.size, 0, 'the stale chat is forgotten, so it can’t come back later')
})

test('each answer counts as using the chat; other people’s chats are kept apart', () => {
  const s = memory()
  const t0 = 1_000_000
  saveChat(s, 'amber@crazyseal.com', 'chat-1', t0)
  saveChat(s, 'amber@crazyseal.com', 'chat-1', t0 + FRESH_AFTER_MS - 10)
  assert.deepEqual(readChat(s, 'amber@crazyseal.com', t0 + FRESH_AFTER_MS + 60_000), { id: 'chat-1', at: t0 + FRESH_AFTER_MS - 10 })
  assert.equal(readChat(s, 'mike@crazyseal.com', t0), null)
  saveChat(s, 'amber@crazyseal.com', null, t0)
  assert.equal(readChat(s, 'amber@crazyseal.com', t0), null, 'New chat forgets it')
})

test('an older format, garbage or blocked storage: start fresh, never throw', () => {
  const s = memory()
  s.setItem('cs_curtis:amber@crazyseal.com', '0b7d6c8e-1111-4111-8111-111111111111')
  assert.equal(readChat(s, 'amber@crazyseal.com'), null, 'a bare id from before the expiry has no time: start fresh')
  assert.equal(s.m.size, 0)
  s.setItem('cs_curtis:amber@crazyseal.com', JSON.stringify({ id: 'x', at: 'yesterday' }))
  assert.equal(readChat(s, 'amber@crazyseal.com'), null)
  const blocked = { getItem() { throw new Error('SecurityError') }, setItem() { throw new Error('SecurityError') }, removeItem() { throw new Error('SecurityError') } }
  assert.equal(readChat(blocked, 'amber@crazyseal.com'), null)
  assert.doesNotThrow(() => saveChat(blocked, 'amber@crazyseal.com', 'chat-1'))
  assert.equal(readChat(null, 'amber@crazyseal.com'), null)
  assert.equal(isFresh(0, FRESH_AFTER_MS - 1), true)
})

test('dictation records in the best audio the browser has: WebM/Opus, else MP4 (Safari), else Ogg', () => {
  assert.equal(pickAudioType((t) => ['audio/webm;codecs=opus', 'audio/mp4'].includes(t)), 'audio/webm;codecs=opus', 'Chrome, Edge')
  assert.equal(pickAudioType((t) => t === 'audio/mp4'), 'audio/mp4', 'Safari')
  assert.equal(pickAudioType((t) => t === 'audio/ogg;codecs=opus'), 'audio/ogg;codecs=opus')
  assert.equal(pickAudioType(() => false), '', 'none listed: the browser chooses')
  assert.equal(pickAudioType(() => { throw new Error('old browser') }), '')
  assert.equal(AUDIO_TYPES[0], 'audio/webm;codecs=opus')
})

test('the microphone button shows wherever the browser can record from a microphone', () => {
  const MediaRecorder = function () {}
  assert.equal(canRecordAudio({ MediaRecorder, navigator: { mediaDevices: { getUserMedia() {} } } }), true)
  assert.equal(canRecordAudio({ navigator: { mediaDevices: { getUserMedia() {} } } }), false, 'no MediaRecorder')
  assert.equal(canRecordAudio({ MediaRecorder, navigator: {} }), false, 'no microphone access (http, old browser)')
  assert.equal(canRecordAudio(undefined), false)
})

test('what was said is written after what was already typed', () => {
  assert.equal(withDictation('', 'hello there'), 'hello there')
  assert.equal(withDictation('On quote Q-1042:', 'the total is wrong'), 'On quote Q-1042: the total is wrong')
  assert.equal(withDictation('First line\n', 'second line'), 'First line\nsecond line')
  assert.equal(withDictation('Typed', ''), 'Typed')
  assert.equal(withDictation('abc', 'defghij', 6), 'abc de', 'never longer than the box allows')
  assert.equal(formatElapsed(0), '0:00')
  assert.equal(formatElapsed(7_400), '0:07')
  assert.equal(formatElapsed(65_000), '1:05')
})

test('a microphone that won’t open says what to do', () => {
  assert.match(microphoneError({ name: 'NotAllowedError' }), /blocked for this site/)
  assert.match(microphoneError({ name: 'NotFoundError' }), /No microphone/)
  assert.match(microphoneError({ name: 'NotReadableError' }), /Another app/)
  assert.match(microphoneError(new Error('?')), /couldn’t start/)
})

test('recordings go as 16 kHz mono 16-bit WAV, which every transcription model reads', () => {
  const samples = new Float32Array([0, 0.5, -0.5, 1, -1, 2])
  const v = new DataView(encodeWav(samples))
  const text = (at, n) => String.fromCharCode(...Array.from({ length: n }, (_, i) => v.getUint8(at + i)))
  assert.equal(WAV_RATE, 16000)
  assert.deepEqual([text(0, 4), text(8, 4), text(12, 4), text(36, 4)], ['RIFF', 'WAVE', 'fmt ', 'data'])
  assert.deepEqual([v.getUint16(20, true), v.getUint16(22, true), v.getUint32(24, true), v.getUint16(34, true)], [1, 1, 16000, 16])
  assert.equal(v.getUint32(40, true), samples.length * 2)
  assert.equal(v.byteLength, 44 + samples.length * 2)
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((i) => v.getInt16(44 + i * 2, true)), [0, 16383, -16384, 32767, -32768, 32767], 'scaled and clipped')
  assert.deepEqual(Array.from(mixToMono([new Float32Array([1, 0]), new Float32Array([0, 1])])), [0.5, 0.5])
  const one = new Float32Array([0.25])
  assert.equal(mixToMono([one]), one)
  assert.ok(encodeWav(new Float32Array(16000 * 60)).byteLength < 3 * 1024 * 1024, 'a full minute fits the server’s limit')
})
