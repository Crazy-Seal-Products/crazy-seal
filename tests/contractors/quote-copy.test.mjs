// A contractor-page quote request whose email to the contractor failed while Crazy Seal's copy went:
// the contractor's copy is retried until it goes (review round 1, R8). When neither went, the whole
// request is sent again by resendUnsentQuotes instead (docs/statecharts/replay/crazy-seal/quote-requests.test.mjs).
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, mail } from '../helpers.mjs'

const { cleanQuote, notifyQuote, recordQuote, resendUnsentQuotes } = await import('@/lib/contractors/quote')
const { deliverDue } = await import('@/lib/outbox')

const TEAM = process.env.LEAD_NOTIFICATION_EMAIL || 'info@crazyseal.com'
const form = { slug: 'roadside-rv-repair', name: 'Dana Lopez', email: 'dana@example.com', zip: '35007', size: '32', message: 'Leak over the slide-out', turnstile_token: 'ok' }

function world() {
  return setup({
    tables: {
      contractors: [{ id: 'c-1', slug: 'roadside-rv-repair', segment: 'rv', company: 'Roadside RV Repair', first_name: 'Chase', goes_by: null, last_name: 'Stiver', email: 'chase@example.com', is_listed: true }],
      contractor_redirects: [], leads: [], visitors: [], sessions: [], journey_events: [], outbox: [],
    },
    unique: { outbox: [['dedupe_key']] },
  })
}

test('the contractor\'s email failed and the team\'s went: the contractor\'s copy is retried until it goes', async () => {
  const db = world()
  const recorded = await recordQuote(cleanQuote(form), {})
  globalThis.__cs.mailFails = (m) => (m.to === 'chase@example.com' ? 'ETIMEDOUT' : false)
  const quiet = console.error
  console.error = () => {}
  try {
    await notifyQuote(recorded)
  } finally {
    console.error = quiet
  }
  assert.deepEqual(mail().map((m) => m.to), [TEAM])
  assert.match(mail()[0].html, /Emailing it to chase@example\.com failed, so please pass it on/, 'the team copy is worded as before')
  assert.equal(await resendUnsentQuotes({ leadId: recorded.leadId }), 0, 'the request as a whole is not sent again')
  const row = db.tables.outbox.find((r) => r.payload.to === 'chase@example.com')
  assert.ok(row, 'the contractor\'s copy is queued')

  globalThis.__cs.mailFails = false
  row.next_attempt_at = new Date(Date.now() - 1000).toISOString()
  await deliverDue()
  assert.deepEqual(mail().map((m) => m.to), [TEAM, 'chase@example.com'])
  assert.match(mail()[1].subject, /New quote request from Dana Lopez/)
  assert.equal(mail()[1].replyTo, 'dana@example.com')
})

test('both emails going needs no retry, and no email on file queues nothing for the contractor', async () => {
  let db = world()
  await notifyQuote(await recordQuote(cleanQuote(form), {}))
  assert.equal(db.tables.outbox.length, 0)
  db = world()
  db.tables.contractors[0].email = null
  await notifyQuote(await recordQuote(cleanQuote(form), {}))
  assert.deepEqual(mail().map((m) => m.to), [TEAM])
  assert.equal(db.tables.outbox.length, 0)
})
