// Crazy Curtis (the public site chat) and "Talk to a person" are open to anyone, so nothing they
// offer is unlimited: per visitor (a burst and a day), per chat, per email address, and a daily
// ceiling for the whole site (src/lib/ai/public-limits.ts). Generous for people; a wall for loops.
import test, { mock } from 'node:test'
import assert from 'node:assert/strict'
import { setup, post, request } from '../helpers.mjs'

process.env.GMAIL_CLIENT_ID = 'id'
process.env.GMAIL_CLIENT_SECRET = 'secret'
process.env.GMAIL_REFRESH_TOKEN = 'token'

const { POST: chat, GET: reopen } = await import('@/app/api/assistant/chat/route')
const { POST: handoff } = await import('@/app/api/assistant/handoff/route')
const limits = await import('@/lib/ai/public-limits')
const { callerOverLimit, LOOKUP_LIMITS } = await import('@/lib/orders/lookup')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')

const DAY_START = Date.parse('2026-12-14T00:01:00Z')

function world() {
  resetLocalRateLimits()
  limits.resetCeilingLogs()
  delete process.env.AI_CUSTOMER_DAILY_MESSAGES
  delete process.env.SITE_HANDOFF_DAILY
  const db = setup({
    tables: { rate_limits: [], ai_conversations: [], ai_messages: [], support_tickets: [], support_messages: [], staff: [], admin_role_permissions: [] },
  })
  // The ticket number the database would give a request to a person.
  let n = 1000
  db.hooks.before.push(({ table, op, query }) => {
    if (table === 'support_tickets' && op === 'insert') query.payload = query.payload.map((r) => ({ number: ++n, status: 'new', ...r }))
  })
  return db
}

const at = (ms) => mock.timers.setTime(ms)
const fromIp = (ip) => request('/api/assistant/chat/', { method: 'POST', body: {}, ip })

test('one visitor: 20 messages in five minutes, then "slow down"; 150 in a day, then a break; others unaffected', async () => {
  world()
  mock.timers.enable({ apis: ['Date'], now: DAY_START })
  try {
    for (let i = 0; i < limits.SITE_CHAT_LIMITS.ipBurst.max; i++) assert.equal(await limits.chatMessageRefused(fromIp('198.51.100.1')), null, `message ${i + 1}`)
    assert.match((await limits.chatMessageRefused(fromIp('198.51.100.1'))).error, /too quickly/)
    assert.equal(await limits.chatMessageRefused(fromIp('198.51.100.2')), null, 'another visitor is fine')

    // Through the day, never too fast: the 151st message of the day is refused, with what still works.
    world()
    let sent = 0
    for (let window = 0; sent < limits.SITE_CHAT_LIMITS.ipDaily.max; window++) {
      at(DAY_START + window * 5 * 60_000)
      for (let i = 0; i < 15 && sent < limits.SITE_CHAT_LIMITS.ipDaily.max; i++, sent++) assert.equal(await limits.chatMessageRefused(fromIp('198.51.100.1')), null, `message ${sent + 1}`)
    }
    at(DAY_START + 12 * 60 * 60_000)
    const refused = await limits.chatMessageRefused(fromIp('198.51.100.1'))
    assert.equal(refused.status, 429)
    assert.match(refused.error, /track your order or talk to a person below, or call us at \(800\) 963-0131/)
    // The next day it starts again.
    at(DAY_START + 24 * 60 * 60_000)
    assert.equal(await limits.chatMessageRefused(fromIp('198.51.100.1')), null)
  } finally {
    mock.timers.reset()
  }
})

test('new chats: 10 an hour and 30 a day from one visitor (each also needs Turnstile)', async () => {
  world()
  mock.timers.enable({ apis: ['Date'], now: DAY_START })
  try {
    let started = 0
    for (let hour = 0; hour < 4; hour++) {
      at(DAY_START + hour * 60 * 60_000)
      for (let i = 0; i < limits.SITE_CHAT_LIMITS.newChatsHourly.max; i++) {
        const refused = await limits.newChatRefused(fromIp('198.51.100.7'))
        if (!refused) started++
      }
      if (hour === 0) assert.ok(await limits.newChatRefused(fromIp('198.51.100.7')), 'the 11th in an hour is refused')
    }
    assert.equal(started, limits.SITE_CHAT_LIMITS.newChatsDaily.max, 'no more than 30 in the day')
  } finally {
    mock.timers.reset()
  }
})

test('the whole site: past the daily ceiling Curtis says he is busy, without starting a chat; Talk to a person still works', async () => {
  const db = world()
  process.env.AI_CUSTOMER_DAILY_MESSAGES = '3'
  const original = console.error
  const logged = []
  console.error = (...args) => logged.push(args.join(' '))
  try {
    const statuses = []
    for (let i = 0; i < 4; i++) statuses.push((await post(chat, '/api/assistant/chat/', { message: 'Will it work on my RV roof?', turnstileToken: 'ok' }, { ip: `198.51.100.${20 + i}` })).status)
    assert.deepEqual(statuses, [200, 200, 200, 503])
    const busy = await post(chat, '/api/assistant/chat/', { message: 'Hello?', turnstileToken: 'ok' }, { ip: '198.51.100.30' })
    assert.match((await busy.json()).error, /Curtis is very busy right now/)
    assert.equal(db.rows('ai_conversations').length, 3, 'a refused message starts no chat')
    assert.ok(logged.some((l) => l.includes('site-wide limit of 3 a day is reached')), 'the ceiling shows in the logs')
    const person = await post(handoff, '/api/assistant/handoff/', { name: 'Dana', email: 'dana@example.com', message: 'Where is my order?', turnstileToken: 'ok' }, { ip: '198.51.100.31' })
    assert.equal(person.status, 200)
  } finally {
    console.error = original
  }
})

test('messages turned away by a visitor limit don’t use up the site’s ceiling', async () => {
  world()
  process.env.AI_CUSTOMER_DAILY_MESSAGES = '25'
  for (let i = 0; i < 30; i++) await post(chat, '/api/assistant/chat/', { message: 'hi' }, { ip: '198.51.100.40' })
  // One visitor got 10 new chats (the hourly cap), the rest were refused before the ceiling counted them.
  const other = await post(chat, '/api/assistant/chat/', { message: 'hi', turnstileToken: 'ok' }, { ip: '198.51.100.41' })
  assert.equal(other.status, 200)
})

test('Talk to a person: 3 requests a day from one chat, 3 confirmation emails a day to one address, and a site-wide ceiling', async () => {
  const db = world()
  // One address, from different places: the 4th sends no email and files no ticket.
  const ask = (email, ip, extra = {}) => post(handoff, '/api/assistant/handoff/', { name: 'Dana', email, message: 'Help with my order', turnstileToken: 'ok', ...extra }, { ip })
  const statuses = []
  for (let i = 0; i < 4; i++) statuses.push((await ask('target@example.com', `198.51.100.${50 + i}`)).status)
  assert.deepEqual(statuses, [200, 200, 200, 429])
  assert.equal(db.rows('support_tickets').length, 3)
  assert.equal((await ask('someone.else@example.com', '198.51.100.60')).status, 200)

  // One chat (its signed token), different addresses: 3 a day.
  world()
  const first = await (await ask('a@example.com', '198.51.100.70')).json()
  const chatStatuses = []
  for (let i = 0; i < 3; i++) chatStatuses.push((await ask(`b${i}@example.com`, `198.51.100.${71 + i}`, { conversationId: first.conversationId, token: first.token })).status)
  assert.deepEqual(chatStatuses, [200, 200, 429])

  // The whole site.
  world()
  process.env.SITE_HANDOFF_DAILY = '2'
  const original = console.error
  console.error = () => {}
  try {
    const site = []
    for (let i = 0; i < 3; i++) site.push((await ask(`c${i}@example.com`, `198.51.100.${80 + i}`)).status)
    assert.deepEqual(site, [200, 200, 503])
  } finally {
    console.error = original
  }
})

test('Talk to a person from one visitor: 5 in ten minutes, 10 in a day', async () => {
  world()
  mock.timers.enable({ apis: ['Date'], now: DAY_START })
  try {
    const visitor = () => request('/api/assistant/handoff/', { method: 'POST', body: {}, ip: '198.51.100.90' })
    for (let i = 0; i < limits.HANDOFF_LIMITS.ipBurst.max; i++) assert.equal(await limits.handoffRefused(visitor()), null)
    assert.ok(await limits.handoffRefused(visitor()), 'the 6th in ten minutes')
    at(DAY_START + 10 * 60_000)
    // Five more allowed (10 in the day), then no more today.
    for (let i = 0; i < 4; i++) assert.equal(await limits.handoffRefused(visitor()), null)
    at(DAY_START + 20 * 60_000)
    assert.equal(await limits.handoffRefused(visitor()), null, 'the 10th of the day')
    assert.match((await limits.handoffRefused(visitor())).error, /a few requests already today/)
  } finally {
    mock.timers.reset()
  }
})

test('reopening a chat is bounded too', async () => {
  world()
  const statuses = new Set()
  for (let i = 0; i <= limits.SITE_CHAT_LIMITS.ipReads.max; i++) statuses.add((await reopen(request('/api/assistant/chat/?conversationId=x&token=y', { ip: '198.51.100.95' }))).status)
  assert.ok(statuses.has(404) && statuses.has(429))
})

test('order lookups: 8 in fifteen minutes and 40 a day from one visitor', async () => {
  world()
  mock.timers.enable({ apis: ['Date'], now: DAY_START })
  try {
    const me = ['ip:198.51.100.99']
    let allowed = 0
    for (let window = 0; window < 8; window++) {
      at(DAY_START + window * 15 * 60_000)
      for (let i = 0; i < LOOKUP_LIMITS.caller.max; i++) if (!(await callerOverLimit(me))) allowed++
    }
    assert.equal(allowed, LOOKUP_LIMITS.callerDaily.max)
  } finally {
    mock.timers.reset()
  }
})
