// The Curtis panel's chat memory (a chat left unused starts fresh) and dictation's pure parts.
import test from 'node:test'
import assert from 'node:assert/strict'

const { FRESH_AFTER_MS, readChat, saveChat, isFresh } = await import('@/components/curtis/chat-store')
const { recognitionFor, heardSoFar, withDictation, dictationError } = await import('@/components/curtis/dictation')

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

test('dictation uses the browser’s speech recognition where there is one (not Firefox)', () => {
  class Std {}
  class Webkit {}
  assert.equal(recognitionFor({ SpeechRecognition: Std, webkitSpeechRecognition: Webkit }), Std)
  assert.equal(recognitionFor({ webkitSpeechRecognition: Webkit }), Webkit, 'Chrome and Safari')
  assert.equal(recognitionFor({}), null, 'Firefox: no button')
  assert.equal(recognitionFor(undefined), null)
})

test('what was heard is written after what was already typed', () => {
  const results = [
    { isFinal: true, 0: { transcript: 'The send button' } },
    { isFinal: true, 0: { transcript: ' on quotes   spins' } },
    { isFinal: false, 0: { transcript: ' forever' } },
  ]
  assert.equal(heardSoFar(results), 'The send button on quotes spins forever')
  assert.equal(heardSoFar([]), '')
  assert.equal(withDictation('', 'hello there'), 'hello there')
  assert.equal(withDictation('On quote Q-1042:', 'the total is wrong'), 'On quote Q-1042: the total is wrong')
  assert.equal(withDictation('First line\n', 'second line'), 'First line\nsecond line')
  assert.equal(withDictation('Typed', ''), 'Typed', 'nothing heard yet: the box is unchanged')
  assert.equal(withDictation('abc', 'defghij', 6), 'abc de', 'never longer than the box allows')
})

test('dictation errors: say what to do, and stay quiet when they stopped or said nothing', () => {
  assert.equal(dictationError('aborted'), null)
  assert.equal(dictationError('no-speech'), null)
  assert.match(dictationError('not-allowed'), /microphone is blocked/)
  assert.match(dictationError('service-not-allowed'), /microphone is blocked/)
  assert.match(dictationError('audio-capture'), /No microphone/)
  assert.match(dictationError('network'), /internet connection/)
  assert.match(dictationError('something-new'), /Dictation stopped/)
})
