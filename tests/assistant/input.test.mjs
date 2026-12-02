// The site chat's public routes read their JSON like the other public forms: a field of the wrong
// type (a number, a list, an object) is a 400, never a crash (review round 1, section 2).
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, post } from '../helpers.mjs'

const { POST: handoff } = await import('@/app/api/assistant/handoff/route')
const { POST: chat } = await import('@/app/api/assistant/chat/route')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')

function world() {
  resetLocalRateLimits()
  return setup({ tables: { rate_limits: [], ai_conversations: [], ai_messages: [], support_tickets: [] } })
}

test('talk to a person: fields of the wrong type are refused as bad input', async () => {
  world()
  for (const [i, body] of [{ name: 42, email: 'dana@example.com', message: 'Help' }, { name: 'Dana', email: ['dana@example.com'], message: 'Help' }, { name: 'Dana', email: 'dana@example.com', message: { text: 'Help' } }, { name: 'Dana', email: 'a@example.com, b@example.com', message: 'Help' }].entries()) {
    const res = await post(handoff, '/api/assistant/handoff/', body, { ip: `203.0.113.${40 + i}` })
    assert.equal(res.status, 400, JSON.stringify(body))
  }
})

test('chat: a message that is not text is refused as bad input', async () => {
  world()
  for (const [i, message] of [42, ['hi'], { text: 'hi' }].entries()) {
    const res = await post(chat, '/api/assistant/chat/', { message }, { ip: `203.0.113.${60 + i}` })
    assert.equal(res.status, 400, JSON.stringify(message))
  }
})
