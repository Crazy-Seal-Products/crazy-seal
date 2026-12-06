// The site's lead form route (/api/leads): the lead is saved, and its follow-up (staff email,
// auto-reply, Zoho push, Meta event) is queued before the response and retried until it goes.
// (Blocker 3, Should-fix 4 and findings N3 and N4 of the 2026-12 review.)
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, post, runAfter, mail, json } from '../helpers.mjs'

process.env.ZOHO_CLIENT_ID = 'test-id'
process.env.ZOHO_CLIENT_SECRET = 'test-secret'
process.env.ZOHO_REFRESH_TOKEN = 'test-refresh'
process.env.NEXT_PUBLIC_META_PIXEL_ID = '1234567890'
process.env.META_CAPI_ACCESS_TOKEN = 'test-capi-token'

const { POST } = await import('@/app/api/leads/route')
const { deliverDue } = await import('@/lib/outbox')
const { forgetZohoToken } = await import('@/lib/zoho/client')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')

const TEAM = process.env.LEAD_NOTIFICATION_EMAIL || 'info@crazyseal.com'

/** A fake Zoho and Meta. zoho(lead) returns the row Zoho answers with for an insert. */
function world({ zoho = () => ({ status: 'success', code: 'SUCCESS', details: { id: 'zoho-1' } }), zohoStatus = 201, meta = () => json({ events_received: 1 }) } = {}) {
  const calls = { zohoTokens: 0, zohoLeads: [], zohoNotes: [], meta: [] }
  forgetZohoToken()
  resetLocalRateLimits()
  const db = setup({
    tables: { leads: [], visitors: [], sessions: [], journey_events: [], outbox: [] },
    unique: { outbox: [['dedupe_key']] },
    fetch: async (url, init) => {
      if (url.includes('accounts.zoho.com/oauth')) {
        calls.zohoTokens++
        return json({ access_token: `token-${calls.zohoTokens}`, expires_in: 3600 })
      }
      if (/\/crm\/v7\/Leads\/[^/]+\/Notes$/.test(url)) {
        calls.zohoNotes.push({ url, body: JSON.parse(init.body) })
        return json({ data: [{ status: 'success', code: 'SUCCESS', details: { id: 'note-1' } }] }, 201)
      }
      if (url.endsWith('/crm/v7/Leads')) {
        const lead = JSON.parse(init.body).data[0]
        calls.zohoLeads.push(lead)
        const row = zoho(lead)
        return row === 'down' ? new Response('Service Unavailable', { status: 503 }) : json({ data: [row] }, zohoStatus)
      }
      if (url.includes('graph.facebook.com')) {
        calls.meta.push(JSON.parse(init.body))
        return meta()
      }
    },
  })
  return { db, calls }
}

const form = (extra = {}) => ({
  name: 'Dana Lopez', email: 'Dana@Example.com', phone: '555-0199', city: 'Tampa', state: 'FL', zip_code: '33601',
  project_type: 'RV Roof', rv_length: '32', lead_type: 'quote', message: 'Leak over the slide-out', source_page: '/contact',
  photo_urls: ['https://media.crazyseal.com/user-uploads/lead-photos/1-a.jpg'], turnstile_token: 'ok', event_id: 'evt-1', website: '', ...extra,
})
const send = (extra, opts) => post(POST, '/api/leads/', form(extra), opts)
const outbox = (db) => Object.fromEntries(db.tables.outbox.map((r) => [r.topic, r]))

test('the follow-up is in the outbox before the response, and delivered after it', async () => {
  const { db, calls } = world()
  const res = await send()
  assert.equal(res.status, 200)
  assert.equal(db.tables.leads.length, 1)
  assert.equal(db.tables.leads[0].email, 'dana@example.com')
  // Nothing has been sent yet, but nothing can be lost either: it is all written down.
  assert.deepEqual(db.tables.outbox.map((r) => [r.topic, r.status]).sort(), [['lead.auto_reply', 'pending'], ['lead.meta', 'pending'], ['lead.notification', 'pending'], ['lead.zoho', 'pending']])
  assert.equal(mail().length, 0)
  assert.equal(calls.zohoLeads.length, 0)

  await runAfter()
  assert.deepEqual(mail().map((m) => m.to).sort(), [TEAM, 'dana@example.com'].sort())
  assert.equal(calls.zohoLeads.length, 1)
  assert.equal(calls.zohoLeads[0].Email, 'dana@example.com')
  assert.equal(calls.meta.length, 1)
  assert.equal(calls.meta[0].data[0].event_id, 'evt-1')
  assert.ok(db.tables.outbox.every((r) => r.status === 'sent'))
  assert.equal(db.tables.leads[0].zoho_lead_id, 'zoho-1')
  assert.ok(db.tables.leads[0].zoho_synced_at)
})

test('if the server stops right after answering, the cron still delivers everything', async () => {
  const { db, calls } = world()
  assert.equal((await send()).status, 200)
  globalThis.__cs.after.length = 0 // the after() work never ran
  assert.equal(mail().length, 0)
  const run = await deliverDue()
  assert.equal(run.sent, 4)
  assert.equal(mail().length, 2)
  assert.equal(calls.zohoLeads.length, 1)
  assert.equal(db.tables.leads[0].zoho_lead_id, 'zoho-1')
})

test('Gmail down: the emails wait and go on a later run, without sending Zoho twice', async () => {
  const { db, calls } = world()
  globalThis.__cs.mailFails = 'ETIMEDOUT'
  await send()
  await runAfter()
  const first = outbox(db)
  assert.equal(first['lead.notification'].status, 'pending')
  assert.equal(first['lead.auto_reply'].status, 'pending')
  assert.match(first['lead.notification'].last_error, /Gmail is unreachable/)
  assert.ok(first['lead.notification'].next_attempt_at > new Date().toISOString(), 'a wait before the next try')
  assert.equal(first['lead.zoho'].status, 'sent')

  // Gmail is back; the wait has passed.
  globalThis.__cs.mailFails = false
  for (const row of db.tables.outbox) row.next_attempt_at = new Date(Date.now() - 1000).toISOString()
  const run = await deliverDue()
  assert.equal(run.sent, 2)
  assert.equal(mail().length, 2)
  assert.equal(calls.zohoLeads.length, 1, 'Zoho was not pushed a second time')
})

test('a row is only ever delivered by the caller that claims it', async () => {
  const { db } = world()
  await send()
  globalThis.__cs.after.length = 0
  const [a, b] = await Promise.all([deliverDue(), deliverDue()])
  assert.equal(a.sent + b.sent, 4, 'each of the four jobs went exactly once')
  assert.equal(mail().length, 2)
  assert.ok(db.tables.outbox.every((r) => r.attempts === 1))
})

test('a repeat enquiry links to the lead Zoho already has and adds a note, instead of being dropped', async () => {
  const { db, calls } = world({ zoho: () => ({ status: 'error', code: 'DUPLICATE_DATA', message: 'duplicate data', details: { api_name: 'Email', id: 'zoho-existing' } }), zohoStatus: 202 })
  await send()
  await runAfter()
  assert.equal(db.tables.leads[0].zoho_lead_id, 'zoho-existing')
  assert.equal(db.tables.leads[0].zoho_sync_error, null)
  assert.equal(calls.zohoNotes.length, 1)
  assert.match(calls.zohoNotes[0].url, /\/Leads\/zoho-existing\/Notes$/)
  assert.match(calls.zohoNotes[0].body.data[0].Note_Content, /Leak over the slide-out/)
  assert.deepEqual(outbox(db)['lead.zoho'].result, { zohoLeadId: 'zoho-existing', duplicate: true })
})

test('Zoho refusing the data is recorded on the lead and not retried forever; Zoho being down is retried', async () => {
  let w = world({ zoho: () => ({ status: 'error', code: 'INVALID_DATA', message: 'invalid data', details: { api_name: 'Lead_Source' } }), zohoStatus: 202 })
  await send()
  await runAfter()
  assert.equal(outbox(w.db)['lead.zoho'].status, 'dead')
  assert.match(w.db.tables.leads[0].zoho_sync_error, /INVALID_DATA \(Lead_Source\)/)
  assert.equal(w.db.tables.leads[0].zoho_lead_id, undefined)

  w = world({ zoho: () => 'down' })
  await send()
  await runAfter()
  assert.equal(outbox(w.db)['lead.zoho'].status, 'pending')
  assert.match(w.db.tables.leads[0].zoho_sync_error, /HTTP 503/)
})

test('one Zoho token serves many leads', async () => {
  const { calls } = world()
  await send({ email: 'a@example.com' }, { ip: '198.51.100.1' })
  await send({ email: 'b@example.com' }, { ip: '198.51.100.2' })
  await runAfter()
  assert.equal(calls.zohoLeads.length, 2)
  assert.equal(calls.zohoTokens, 1)
})

test('the email has to be exactly one address, and odd field types are a 400, not a crash', async () => {
  const { db } = world()
  assert.equal((await send({ email: 'a@x.com, b@y.com, c@z.com' })).status, 400)
  assert.equal((await send({ email: 'a@x.com\nBcc: b@y.com' })).status, 400)
  assert.equal((await send({ email: ['a@x.com'] })).status, 400)
  assert.equal((await send({ name: { first: 'Dana' } })).status, 400, 'a name that is not text')
  assert.equal((await send({ name: ['Dana'] })).status, 400)
  assert.equal((await post(POST, '/api/leads/', 'not json')).status, 400)
  assert.equal((await post(POST, '/api/leads/', [1, 2])).status, 400)
  assert.equal(db.tables.leads.length, 0)
  assert.equal(db.tables.outbox.length, 0)
})

test('long fields are cut, and photos that are not on our media host are left out', async () => {
  const { db } = world()
  const res = await send({ message: 'x'.repeat(20000), name: 'N'.repeat(500), photo_urls: ['https://evil.example/a.jpg', 'https://media.crazyseal.com/user-uploads/lead-photos/ok.jpg', 42], lead_type: 'DROP TABLE' })
  assert.equal(res.status, 200)
  const lead = db.tables.leads[0]
  assert.equal(lead.message.length, 5000)
  assert.equal(lead.name.length, 120)
  assert.deepEqual(lead.photo_urls, ['https://media.crazyseal.com/user-uploads/lead-photos/ok.jpg'])
  assert.equal(lead.lead_type, 'contact')
})

test('typed HTML reaches the customer and staff as text', async () => {
  world()
  await send({ name: '<img src=x onerror=alert(1)> Lopez', message: '<a href="https://evil.example">click</a>' })
  await runAfter()
  for (const m of mail()) {
    assert.ok(!m.html.includes('<img src=x'), `no injected tag in the email to ${m.to}`)
    assert.ok(!m.html.includes('<a href="https://evil.example"'))
  }
})

test('honeypot, Turnstile and the per-IP limit', async () => {
  let { db } = world()
  assert.equal((await send({ website: 'http://spam.example' })).status, 200)
  assert.equal(db.tables.leads.length, 0, 'the honeypot looks successful and saves nothing')
  assert.equal((await send({ turnstile_token: '' })).status, 400)

  ;({ db } = world())
  globalThis.fetch = async () => json({ success: false, 'error-codes': ['invalid-input-response'] })
  assert.equal((await send()).status, 403)
  assert.equal(db.tables.leads.length, 0)

  ;({ db } = world())
  for (let i = 0; i < 10; i++) assert.equal((await send({ email: `p${i}@example.com` })).status, 200)
  assert.equal((await send({ email: 'p11@example.com' })).status, 429, 'the eleventh in ten minutes from one IP')
  assert.equal((await send({ email: 'q@example.com' }, { ip: '198.51.100.77' })).status, 200, 'another visitor is unaffected')
  assert.equal(db.tables.leads.length, 11)
})

test('before the outbox migration is applied, the follow-up is still sent, directly', async () => {
  const { db, calls } = world()
  db.hooks.before.push(({ table }) => {
    if (table === 'outbox') throw Object.assign(new Error('relation "public.outbox" does not exist'), { code: '42P01' })
  })
  // Nor its functions.
  delete db.functions.insert_with_outbox
  delete db.functions.outbox_claim
  // ...and leads has no zoho_sync_error column yet (it comes with the same migration).
  db.missingColumns.leads = ['zoho_sync_error']
  assert.equal((await send()).status, 200)
  assert.equal(db.tables.leads.length, 1)
  await runAfter()
  assert.equal(mail().length, 2)
  assert.equal(calls.zohoLeads.length, 1)
  assert.equal(db.tables.leads[0].zoho_lead_id, 'zoho-1', 'the Zoho id is still written on the lead, as it was before this change')
  assert.ok(db.tables.leads[0].zoho_synced_at)
  // The outbox job has nothing to deliver yet: it reports an empty run, not a failure.
  const run = await deliverDue()
  assert.equal(run.error, undefined)
  const { runJob, resetLocalJobGuard } = await import('@/lib/ops/jobs')
  resetLocalJobGuard()
  const quiet = console.warn
  console.warn = () => {}
  try {
    assert.equal((await runJob('outbox', { trusted: true, trigger: 'schedule' })).outcome?.ok, true)
  } finally {
    console.warn = quiet
  }
})

// ─── Review round 1: R7 (durability) and R9 (Zoho repeat enquiries) ───

test('a lead and its deliveries are saved together: if the transaction fails, neither is there (R7)', async () => {
  const { db } = world()
  db.failNextSubmission = true
  const quiet = console.error
  console.error = () => {}
  let res
  try {
    res = await send({}, { ip: '203.0.113.201' })
  } finally {
    console.error = quiet
  }
  assert.equal(res.status, 500, 'the visitor is told it did not go through')
  assert.equal(db.tables.leads.length, 0)
  assert.equal(db.tables.outbox.length, 0)
  // Sent again, it all goes in together.
  assert.equal((await send({}, { ip: '203.0.113.202' })).status, 200)
  assert.equal(db.tables.leads.length, 1)
  assert.deepEqual(Object.keys(outbox(db)).sort(), ['lead.auto_reply', 'lead.meta', 'lead.notification', 'lead.zoho'])
  assert.ok(db.tables.outbox.every((r) => r.subject_id === db.tables.leads[0].id))
})

test('a worker whose lock ran out cannot overwrite the result of the worker that took the row over (R7)', async () => {
  const { db } = world()
  await send({}, { ip: '203.0.113.203' })
  const row = outbox(db)['lead.notification']
  // Worker A claims everything and starts sending the staff email, but Gmail hangs.
  let releaseA
  const hang = new Promise((r) => (releaseA = r))
  // The staff email: A's first try hangs and then times out (as does its own retry); B's goes.
  let n = 0
  globalThis.__cs.mailFails = (message) => {
    if (message.to !== TEAM) return false
    n++
    if (n === 1) return hang.then(() => 'ETIMEDOUT')
    return n === 2 ? false : 'ETIMEDOUT'
  }
  const workerA = deliverDue({ ids: [row.id] })
  await new Promise((r) => setTimeout(r, 20))
  // Its lock runs out; worker B takes the row over and delivers it.
  row.locked_until = new Date(Date.now() - 1000).toISOString()
  const b = await deliverDue({ ids: [row.id] })
  assert.equal(b.sent, 1)
  assert.equal(row.status, 'sent')
  // A finally fails, and must not put the row back to "pending" (which would send it again).
  releaseA()
  const quiet = console.error
  console.error = () => {}
  try {
    await workerA
  } finally {
    console.error = quiet
  }
  assert.equal(row.status, 'sent', 'B\'s result stands')
  assert.equal(mail().filter((m) => m.to === TEAM).length, 1)
})

test('a delivery cut off on its last attempt is given up, not tried a further time (R7)', async () => {
  const { db } = world()
  await send({}, { ip: '203.0.113.204' })
  const row = outbox(db)['lead.notification']
  Object.assign(row, { status: 'sending', attempts: row.max_attempts, locked_until: new Date(Date.now() - 1000).toISOString() })
  const before = mail().length
  await deliverDue({ ids: [row.id] })
  assert.equal(row.status, 'dead')
  assert.match(row.last_error, /cut off during its last attempt/)
  assert.equal(mail().length, before)
})

test('a claimed row with too little of its lock left is not started; a failed claim fails the job (R7)', async () => {
  const { db } = world()
  await send({}, { ip: '203.0.113.205' })
  const row = outbox(db)['lead.notification']
  // The claim gives a lock this short (a slow batch before it used most of it).
  db.functions.outbox_claim = ((real) => (args, d) => real({ ...args, p_lock_seconds: 30 }, d))(db.functions.outbox_claim)
  const run = await deliverDue({ ids: [row.id] })
  assert.equal(run.sent, 0)
  assert.equal(row.status, 'sending', 'left for its lock to run out')
  db.functions.outbox_claim = () => {
    throw new Error('connection reset')
  }
  const quiet = console.error
  console.error = () => {}
  try {
    assert.match((await deliverDue()).error ?? '', /connection reset/)
    const { runJob, resetLocalJobGuard } = await import('@/lib/ops/jobs')
    resetLocalJobGuard()
    const report = await runJob('outbox', { trusted: true, trigger: 'manual', by: 'test' })
    assert.equal(report.outcome?.ok, false, 'the outbox job reports the failure instead of an empty success')
  } finally {
    console.error = quiet
  }
})

test('every try of one email carries the same Message-ID, so a resend is the same message (R7)', async () => {
  const { db } = world()
  await send({}, { ip: '203.0.113.206' })
  await runAfter()
  const row = outbox(db)['lead.notification']
  assert.equal(mail().find((m) => m.to === TEAM).messageId, `<outbox-${row.id}@crazyseal.com>`)
})

test('a repeat enquiry whose note Zoho could not add yet stays queued and adds it on the next try (R9)', async () => {
  let notesDown = true
  const { db, calls } = world({ zoho: () => ({ status: 'error', code: 'DUPLICATE_DATA', details: { api_name: 'Email', id: 'zoho-existing' } }) })
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => (notesDown && /\/Notes$/.test(String(url)) ? new Response('Service Unavailable', { status: 503 }) : originalFetch(url, init))
  await send({}, { ip: '203.0.113.207' })
  const quiet = console.error
  console.error = () => {}
  try {
    await runAfter()
  } finally {
    console.error = quiet
  }
  const row = outbox(db)['lead.zoho']
  assert.equal(row.status, 'pending', 'not recorded as delivered')
  assert.equal(db.tables.leads[0].zoho_lead_id, 'zoho-existing', 'the link is kept meanwhile')
  assert.match(db.tables.leads[0].zoho_sync_error, /waiting to be added/)
  notesDown = false
  row.next_attempt_at = new Date(Date.now() - 1000).toISOString()
  await deliverDue({ ids: [row.id] })
  assert.equal(row.status, 'sent')
  assert.equal(db.tables.leads[0].zoho_sync_error, null)
  assert.equal(calls.zohoNotes.length, 1, 'one note, added once Zoho was back')
})

test('a claimed batch is charged an attempt only for the rows actually started (final check, R7)', async () => {
  const { db } = world()
  await send({}, { ip: '203.0.113.209' })
  // The worker claims all four, starts the first, and is stopped there (a send that never returns).
  let started = 0
  globalThis.__cs.mailFails = () => {
    started++
    return new Promise(() => {})
  }
  void deliverDue({ limit: 4 })
  await new Promise((r) => setTimeout(r, 50))
  const rows = db.tables.outbox
  assert.ok(rows.every((r) => r.status === 'sending'), 'all four were claimed')
  assert.equal(rows.filter((r) => r.attempts === 1).length, 1, 'one was started, and only it was charged')
  assert.equal(rows.filter((r) => r.attempts === 0).length, 3, 'the three never started keep all their tries')
  assert.equal(started, 1)
})
