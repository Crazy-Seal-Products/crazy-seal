// What staff can do about deliveries that didn't go (the admin's Deliveries page): send again,
// dismiss, and send a lead to Zoho. Each needs a signed-in admin whose role can open the page.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, json, mail } from '../helpers.mjs'

process.env.PORTAL_SESSION_SECRET = 'test-session-secret-that-is-long-enough-123'
process.env.PORTAL_ADMIN_USERS = 'eric@companyengineers.com|Eric|salt:hash'
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'publishable'
process.env.ZOHO_CLIENT_ID = 'id'
process.env.ZOHO_CLIENT_SECRET = 'secret'
process.env.ZOHO_REFRESH_TOKEN = 'refresh'

const { startAdminSession } = await import('@/lib/portal/admin/auth')
const { retryDelivery, retryAllFailed, dismissDelivery, sendLeadToZoho, sendMissingLeadsToZoho } = await import('@/lib/portal/admin/delivery-actions')
const { getDeliveries } = await import('@/lib/portal/admin/deliveries')
const { queue, deliverDue } = await import('@/lib/outbox')
const { forgetZohoToken } = await import('@/lib/zoho/client')

const LEAD = '11111111-1111-4111-8111-111111111111'
const lead = (extra = {}) => ({
  id: LEAD, name: 'Dana Lopez', email: 'dana@example.com', phone: '555-0199', location: 'Tampa, FL', lead_type: 'quote', message: 'Leak over the slide-out',
  project_type: 'RV Roof', rv_length: '32', photo_urls: null, zoho_lead_id: null, contractor_id: null, created_at: new Date(Date.now() - 86_400_000).toISOString(), ...extra,
})

async function world({ signedIn = true, zoho = () => ({ status: 'success', details: { id: 'zoho-9' } }), leads = [lead()] } = {}) {
  forgetZohoToken()
  const calls = { leads: [], notes: [] }
  const db = setup({
    tables: { outbox: [], leads, admin_access_log: [], admin_role_permissions: [], staff: [], error_events: [], shopify_sync_state: [] },
    unique: { outbox: [['dedupe_key']] },
    fetch: async (url, init) => {
      if (url.includes('accounts.zoho.com')) return json({ access_token: 't', expires_in: 3600 })
      if (/\/Leads\/[^/]+\/Notes$/.test(url)) {
        calls.notes.push(JSON.parse(init.body))
        return json({ data: [{ status: 'success' }] }, 201)
      }
      if (url.endsWith('/crm/v7/Leads')) {
        calls.leads.push(JSON.parse(init.body).data[0])
        return json({ data: [zoho()] }, 201)
      }
    },
  })
  if (signedIn) await startAdminSession({ email: 'eric@companyengineers.com', name: 'Eric', role: 'developer', via: 'env' })
  return { db, calls }
}

/** A queued email that has already given up. */
async function deadEmail(db, to = 'dana@example.com') {
  await queue([{ kind: 'email', topic: 'lead.auto_reply', dedupeKey: `d:${to}`, subject: { table: 'leads', id: LEAD }, payload: { to, subject: 'We got it', html: 'hi' } }])
  const row = db.tables.outbox.at(-1)
  Object.assign(row, { status: 'dead', attempts: 10, last_error: 'fake: Gmail is unreachable' })
  return row
}

test('someone who is not signed in to the admin can do none of it', async () => {
  const { db } = await world({ signedIn: false })
  const row = await deadEmail(db)
  for (const action of [() => retryDelivery(row.id), () => dismissDelivery(row.id), retryAllFailed, () => sendLeadToZoho(LEAD), sendMissingLeadsToZoho]) {
    await assert.rejects(action(), /NEXT_REDIRECT/, 'sent to sign in')
  }
  assert.equal(row.status, 'dead')
  assert.equal(mail().length, 0)
})

test('Send again delivers a delivery that had given up, and the access log says who did it', async () => {
  const { db } = await world()
  const row = await deadEmail(db)
  assert.deepEqual(await retryDelivery(row.id), { ok: true, message: 'Sent' })
  assert.equal(row.status, 'sent')
  assert.equal(mail().length, 1)
  assert.deepEqual(db.tables.admin_access_log.map((r) => [r.actor_email, r.action]), [['eric@companyengineers.com', 'delivery_retried']])
  assert.equal((await retryDelivery(row.id)).ok, false, 'it already went: nothing is sent twice')
  assert.equal(mail().length, 1)
})

test('Send again reports why it failed again', async () => {
  const { db } = await world()
  const row = await deadEmail(db)
  globalThis.__cs.mailFails = 'ETIMEDOUT'
  const result = await retryDelivery(row.id)
  assert.equal(result.ok, false)
  assert.match(result.error, /Gmail is unreachable/)
  assert.equal(row.status, 'pending', 'and it is back in the queue with fresh attempts')
  assert.equal(row.attempts, 1)
})

test('Dismiss takes a dead delivery off the list without sending it', async () => {
  const { db } = await world()
  const row = await deadEmail(db)
  assert.equal((await dismissDelivery(row.id)).ok, true)
  assert.equal(row.status, 'dismissed')
  assert.equal(row.result.dismissed_by, 'eric@companyengineers.com')
  assert.equal((await deliverDue()).sent, 0)
  assert.equal(mail().length, 0)
  assert.equal((await dismissDelivery('not-a-uuid')).ok, false)
})

test('Send all again tries every delivery that gave up', async () => {
  const { db } = await world()
  await deadEmail(db, 'a@example.com')
  await deadEmail(db, 'b@example.com')
  await deadEmail(db, 'x@example.com, y@example.com') // can never be delivered
  const result = await retryAllFailed()
  assert.deepEqual(result, { ok: true, message: '2 sent, 1 failed again' })
  assert.deepEqual(mail().map((m) => m.to).sort(), ['a@example.com', 'b@example.com'])
})

test('Send to Zoho creates the lead and stamps it', async () => {
  const { db, calls } = await world()
  assert.deepEqual(await sendLeadToZoho(LEAD), { ok: true, message: 'Now in Zoho' })
  assert.equal(db.tables.leads[0].zoho_lead_id, 'zoho-9')
  assert.equal(calls.leads[0].Email, 'dana@example.com')
  assert.match(calls.leads[0].Lead_Form_Comments, /Location: Tampa, FL/)
  assert.deepEqual(await sendLeadToZoho(LEAD), { ok: true, message: 'Already in Zoho' })
  assert.equal(calls.leads.length, 1, 'not pushed a second time')
})

test('Send to Zoho for a repeat customer links to the existing Zoho lead and adds a note', async () => {
  const { db, calls } = await world({ zoho: () => ({ status: 'error', code: 'DUPLICATE_DATA', details: { api_name: 'Email', id: 'zoho-existing' } }) })
  const result = await sendLeadToZoho(LEAD)
  assert.equal(result.ok, true)
  assert.equal(db.tables.leads[0].zoho_lead_id, 'zoho-existing')
  assert.equal(calls.notes.length, 1)
})

test('Send to Zoho says what Zoho said when it refuses', async () => {
  const { db } = await world({ zoho: () => ({ status: 'error', code: 'INVALID_DATA', message: 'invalid data', details: { api_name: 'Phone' } }) })
  const result = await sendLeadToZoho(LEAD)
  assert.equal(result.ok, false)
  assert.match(result.error, /INVALID_DATA \(Phone\)/)
  assert.equal(db.tables.leads[0].zoho_lead_id, null)
})

// Review round 1, R9.
test('Send to Zoho while the lead\'s push is already being sent makes no second push', async () => {
  const { db, calls } = await world()
  await queue([{ kind: 'zoho_lead', topic: 'lead.zoho', dedupeKey: `lead:${LEAD}:zoho`, subject: { table: 'leads', id: LEAD }, payload: { leadId: LEAD, lead: { Last_Name: 'Lopez', Email: 'dana@example.com' } } }])
  const row = db.tables.outbox[0]
  Object.assign(row, { status: 'sending', attempts: 1, locked_until: new Date(Date.now() + 120_000).toISOString() })
  const result = await sendLeadToZoho(LEAD)
  assert.equal(result.ok, false)
  assert.match(result.error, /being sent to Zoho right now/)
  assert.equal(db.tables.outbox.length, 1, 'no second job')
  assert.equal(calls.leads.length, 0)
})

test('Send to Zoho twice for a lead with no earlier push queues one job, and a lead whose note never went gets it', async () => {
  const { db, calls } = await world()
  // Two clicks at once (two tabs): one job between them.
  const [a, b] = await Promise.all([sendLeadToZoho(LEAD), sendLeadToZoho(LEAD)])
  assert.ok(a.ok || b.ok)
  assert.equal(db.tables.outbox.filter((r) => r.kind === 'zoho_lead').length, 1)
  assert.equal(calls.leads.length, 1)

  // A repeat enquiry whose note gave up (Zoho was down for every try): the lead is linked, but
  // Send to Zoho still adds the note instead of saying it is already there.
  const w = await world({ zoho: () => ({ status: 'error', code: 'DUPLICATE_DATA', details: { api_name: 'Email', id: 'zoho-existing' } }), leads: [lead({ zoho_lead_id: 'zoho-existing' })] })
  await queue([{ kind: 'zoho_lead', topic: 'lead.zoho', dedupeKey: `lead:${LEAD}:zoho`, subject: { table: 'leads', id: LEAD }, payload: { leadId: LEAD, lead: { Last_Name: 'Lopez', Email: 'dana@example.com' } } }])
  Object.assign(w.db.tables.outbox[0], { status: 'dead', attempts: 10, last_error: 'Zoho note not added yet: 503' })
  const again = await sendLeadToZoho(LEAD)
  assert.equal(again.ok, true)
  assert.equal(w.calls.notes.length, 1, 'the note went')
  assert.equal(w.db.tables.outbox[0].status, 'sent')
})

test('Send all to Zoho takes site leads only, and the page lists what is waiting', async () => {
  const { db, calls } = await world({
    leads: [
      lead(),
      lead({ id: '22222222-2222-4222-8222-222222222222', email: 'contractor.request@example.com', contractor_id: 'c-1' }), // a contractor-page request: never sent to Zoho
      lead({ id: '33333333-3333-4333-8333-333333333333', email: 'old@example.com', created_at: new Date(Date.now() - 90 * 86_400_000).toISOString() }), // older than the window
    ],
  })
  const row = await deadEmail(db)
  const before = await getDeliveries()
  assert.deepEqual(before.outbox.failed.map((r) => [r.id, r.to]), [[row.id, 'dana@example.com']])
  assert.deepEqual(before.missingLeads.map((l) => l.email), ['dana@example.com'])
  assert.deepEqual(await sendMissingLeadsToZoho(14), { ok: true, message: '1 of 1 now in Zoho' })
  assert.deepEqual(calls.leads.map((l) => l.Email), ['dana@example.com'])
  assert.equal((await getDeliveries()).missingLeads.length, 0)
})
