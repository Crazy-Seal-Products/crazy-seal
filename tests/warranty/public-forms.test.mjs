// The public warranty forms (/api/warranty/register, claim, transfer): saved, checked against the
// Shopify order copy, and their emails queued in the outbox so a failed one is retried.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, post, runAfter, mail } from '../helpers.mjs'

const { POST: register } = await import('@/app/api/warranty/register/route')
const { POST: claim } = await import('@/app/api/warranty/claim/route')
const { POST: transfer } = await import('@/app/api/warranty/transfer/route')
const { deliverDue } = await import('@/lib/outbox')
const { checkWarrantyOrder, recordedOrderCheck, ORDER_CHECK_LABEL } = await import('@/lib/warranty/order-check')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')

const TEAM = process.env.LEAD_NOTIFICATION_EMAIL || 'info@crazyseal.com'
const PHOTO = (n) => `https://media.crazyseal.com/user-uploads/warranty/${n}.jpg`

function world() {
  resetLocalRateLimits()
  return setup({
    tables: {
      warranty_registrations: [], warranty_claims: [], warranty_transfers: [], visitors: [], outbox: [],
      shopify_orders: [
        { shopify_id: 'gid://shopify/Order/1', name: '#9001', email: 'dana@example.com', customer_email: 'dana@example.com', test: false, cancelled_at: null, deleted_at: null },
        { shopify_id: 'gid://shopify/Order/2', name: '#9002', email: 'someone.else@example.com', customer_email: null, test: false, cancelled_at: null, deleted_at: null },
        { shopify_id: 'gid://shopify/Order/3', name: '#9003', email: 'dana@example.com', customer_email: null, test: true, cancelled_at: null, deleted_at: null },
        { shopify_id: 'gid://shopify/Order/4', name: '#9004', email: 'dana@example.com', customer_email: null, test: false, cancelled_at: '2026-10-01T00:00:00Z', deleted_at: null },
      ],
    },
    unique: { outbox: [['dedupe_key']] },
  })
}

const registration = (extra = {}) => ({
  name: 'Dana Lopez', email: 'dana@example.com', phone: '555-0199', order_number: '9001', project_type: 'RV Roof', rv_length: '32',
  install_type: 'contractor', installer_name: 'Chase Stiver', installer_email: 'chase@roofs.example.com',
  before_photo_urls: [PHOTO('before')], after_photo_urls: [PHOTO('after')], rating: 5, experience_notes: 'Great',
  warranty_consent: true, photo_display_consent: true, turnstile_token: 'ok', website: '', ...extra,
})

test('a registration is saved with its order check as Needs review; the customer is told it is being reviewed, and staff are emailed', async () => {
  const db = world()
  const res = await post(register, '/api/warranty/register/', registration())
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.pending_review, true)
  assert.equal(body.certificate_url, undefined, 'no certificate until a reviewer approves it')
  const row = db.tables.warranty_registrations[0]
  assert.equal(row.status, 'submitted')
  assert.equal(row.review_required, true)
  assert.equal(row.order_check, 'matched')
  assert.equal(row.order_shopify_id, 'gid://shopify/Order/1')
  assert.equal(mail().length, 0, 'queued, not sent yet')
  assert.equal(db.tables.outbox.length, 2)
  await runAfter()
  assert.deepEqual(mail().map((m) => m.to).sort(), [TEAM, 'dana@example.com'].sort(), 'the installer gets their copy with the approval, not now')
  const customer = mail().find((m) => m.to === 'dana@example.com')
  assert.equal(customer.subject, 'We Received Your Crazy Seal Warranty Registration')
  assert.ok(!/warranty-certificate/.test(customer.html), 'no certificate link')
  // The staff email keeps the rows it always had, with a link to review it where the certificate was.
  const staff = mail().find((m) => m.to === TEAM)
  assert.ok(!/Order check|Shopify/.test(staff.html))
  assert.deepEqual(
    [...staff.html.matchAll(/white-space:nowrap;">([^<]+)<\/td>/g)].map((m) => m[1].replace(/&#39;/g, "'")),
    ['Name', 'Email', 'Phone', 'Order Number', 'Project Type', 'RV Length', 'Install Type', "Installer's Name", "Installer's Email", 'Experience Rating', 'Experience Notes', 'Photo Display Consent', 'Review it', 'Before Photos', 'After Photos'],
  )
  assert.match(staff.html, new RegExp(`/portal/admin/warranties/${row.id}/`))
  assert.equal(await recordedOrderCheck(row.id), 'matched')
})

test('before migration 060 (no warranty review yet): the certificate goes out with the confirmation, as it always did', async () => {
  const db = world()
  delete db.functions.warranty_review_on
  const res = await post(register, '/api/warranty/register/', registration())
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.match(body.certificate_url, /\/print\/warranty-certificate\/[0-9a-f-]{36}\/\?t=[0-9a-f]{32}$/)
  const row = db.tables.warranty_registrations[0]
  assert.equal(row.review_required, undefined)
  assert.equal(row.status, undefined, 'the database default, as before')
  await runAfter()
  assert.deepEqual(mail().map((m) => m.to).sort(), [TEAM, 'chase@roofs.example.com', 'dana@example.com'].sort())
  assert.ok(mail().some((m) => m.to === 'dana@example.com' && /View Your Warranty Certificate/.test(m.html)))
})

test('the review switched on but its columns missing: saved without the review, the old way, rather than turning the customer away', async () => {
  const db = world()
  db.missingColumns.warranty_registrations = ['review_required']
  const res = await post(register, '/api/warranty/register/', registration())
  assert.equal(res.status, 200)
  assert.ok((await res.json()).certificate_url)
  assert.equal(db.tables.warranty_registrations.length, 1)
  await runAfter()
  assert.equal(mail().length, 3)
})

test('order check: a different buyer, an unknown number, a test order and a cancelled order', async () => {
  world()
  assert.equal((await checkWarrantyOrder('#9002', 'dana@example.com')).order_check, 'matched_other')
  assert.equal((await checkWarrantyOrder('12345', 'dana@example.com')).order_check, 'not_found')
  assert.equal((await checkWarrantyOrder('9003', 'dana@example.com')).order_check, 'not_found', 'a test order is not a purchase')
  assert.equal((await checkWarrantyOrder('9004', 'dana@example.com')).order_check, 'not_found', 'nor is a cancelled one')
  assert.equal((await checkWarrantyOrder('  #9001 ', 'DANA@example.com')).order_check, 'matched')
})

test('an unknown order number does not turn the customer away; the admin shows it needs checking', async () => {
  const db = world()
  const res = await post(register, '/api/warranty/register/', registration({ order_number: 'HD-778812', install_type: 'diy', installer_email: '' }))
  assert.equal(res.status, 200)
  assert.equal(db.tables.warranty_registrations[0].order_check, 'not_found')
  await runAfter()
  assert.equal(mail().filter((m) => m.to === 'dana@example.com').length, 1, 'the customer gets their certificate email as always')
  // What the registration's page in the admin shows staff.
  const recorded = await recordedOrderCheck(db.tables.warranty_registrations[0].id)
  assert.equal(recorded, 'not_found')
  assert.match(ORDER_CHECK_LABEL[recorded], /Check before approving/)
  // A registration from before the check existed, or a database without the columns: no line.
  db.tables.warranty_registrations.push({ id: 'older', order_check: null })
  assert.equal(await recordedOrderCheck('older'), null)
  assert.equal(await recordedOrderCheck('no-such-registration'), null)
})

test('before migration 040 is applied the registration is still saved', async () => {
  const db = world()
  db.missingColumns.warranty_registrations = ['order_check', 'order_checked_at', 'order_shopify_id']
  const res = await post(register, '/api/warranty/register/', registration())
  assert.equal(res.status, 200)
  assert.equal(db.tables.warranty_registrations.length, 1)
  assert.equal(db.tables.warranty_registrations[0].order_check, undefined)
})

test('Gmail down: nobody is told it failed, and the "we received it" email goes on the next run', async () => {
  const db = world()
  globalThis.__cs.mailFails = 'ECONNRESET'
  assert.equal((await post(register, '/api/warranty/register/', registration())).status, 200)
  await runAfter()
  assert.equal(mail().length, 0)
  assert.ok(db.tables.outbox.every((r) => r.status === 'pending' && r.attempts === 1))
  globalThis.__cs.mailFails = false
  for (const row of db.tables.outbox) row.next_attempt_at = new Date(Date.now() - 1000).toISOString()
  assert.equal((await deliverDue()).sent, 2)
  assert.ok(mail().some((m) => m.to === 'dana@example.com' && /Our warranty team is reviewing it/.test(m.html)))
})

test('registration input is checked: one email each, photos on our host, consent', async () => {
  const db = world()
  const bad = async (extra, why) => assert.equal((await post(register, '/api/warranty/register/', registration(extra))).status, 400, why)
  await bad({ email: 'a@x.com, b@y.com' }, 'a list as the customer email')
  await bad({ installer_email: 'a@x.com, b@y.com' }, 'a list as the installer email')
  await bad({ name: ['Dana'] }, 'a name that is not text')
  await bad({ before_photo_urls: ['https://evil.example/a.jpg'] }, 'a photo that is not ours counts as no photo')
  await bad({ after_photo_urls: 'https://media.crazyseal.com/x.jpg' }, 'photos must be a list')
  await bad({ warranty_consent: false }, 'no consent')
  await bad({ order_number: '' }, 'no order number')
  assert.equal(db.tables.warranty_registrations.length, 0)
  assert.equal(db.tables.outbox.length, 0)
})

test('a claim finds the claimant’s registration with or without the #, and both emails are queued', async () => {
  const db = world()
  db.tables.warranty_registrations.push({ id: 'reg-1', order_number: '#9001', email: 'Dana@Example.com', created_at: '2026-10-05T00:00:00Z' })
  const res = await post(claim, '/api/warranty/claim/', { name: 'Dana Lopez', email: 'dana@example.com', order_number: '9001', failure_description: '<b>Seam lifting</b>', photo_urls: [PHOTO('claim')], turnstile_token: 'ok' })
  assert.equal(res.status, 200)
  assert.equal(db.tables.warranty_claims[0].warranty_registration_id, 'reg-1')
  await runAfter()
  assert.deepEqual(mail().map((m) => m.to).sort(), [TEAM, 'dana@example.com'].sort())
  assert.ok(mail().every((m) => !m.html.includes('<b>Seam lifting</b>')), 'typed HTML is escaped')
  assert.equal((await post(claim, '/api/warranty/claim/', { name: 'Dana', email: 'nope', failure_description: 'x', turnstile_token: 'ok' })).status, 400)
})

test('a transfer needs two real addresses and emails the new owner and staff', async () => {
  const db = world()
  const form = { new_owner_name: 'Ruth Carter', new_owner_email: 'ruth@example.com', original_owner_email: 'dana@example.com', order_number: '#9001', turnstile_token: 'ok' }
  assert.equal((await post(transfer, '/api/warranty/transfer/', { ...form, original_owner_email: 'dana@example.com, eve@example.com' })).status, 400)
  assert.equal((await post(transfer, '/api/warranty/transfer/', form)).status, 200)
  assert.equal(db.tables.warranty_transfers.length, 1)
  await runAfter()
  assert.deepEqual(mail().map((m) => m.to).sort(), [TEAM, 'ruth@example.com'].sort())
})

test('the warranty forms share a per-IP limit', async () => {
  const db = world()
  for (let i = 0; i < 10; i++) await post(claim, '/api/warranty/claim/', { name: 'Dana', email: `d${i}@example.com`, failure_description: 'x', turnstile_token: 'ok' })
  assert.equal((await post(register, '/api/warranty/register/', registration())).status, 429)
  assert.equal(db.tables.warranty_registrations.length, 0)
})

test('more photos than a form can send is refused, not cut short; consent has to be exactly true (R17)', async () => {
  const db = world()
  const many = (n, label) => Array.from({ length: n }, (_, i) => PHOTO(`${label}-${i}`))
  let res = await post(register, '/api/warranty/register/', registration({ before_photo_urls: many(31, 'b') }), { ip: '198.51.100.61' })
  assert.equal(res.status, 400)
  assert.equal((await res.json()).error, 'Failed to save registration.', 'main\'s message for this route')
  assert.equal(db.tables.warranty_registrations.length, 0, 'nothing saved with a photo missing')
  res = await post(claim, '/api/warranty/claim/', { name: 'Dana', email: 'dana@example.com', failure_description: 'Leak', photo_urls: many(31, 'c'), turnstile_token: 'ok' }, { ip: '198.51.100.62' })
  assert.equal(res.status, 400)
  assert.equal(db.tables.warranty_claims.length, 0)
  for (const [i, consent] of ['yes', 1, 'true', {}].entries()) {
    res = await post(register, '/api/warranty/register/', registration({ warranty_consent: consent }), { ip: `198.51.100.${70 + i}` })
    assert.equal(res.status, 400, JSON.stringify(consent))
  }
  assert.equal(db.tables.warranty_registrations.length, 0)
  // Thirty is fine.
  res = await post(register, '/api/warranty/register/', registration({ before_photo_urls: many(30, 'b') }), { ip: '198.51.100.80' })
  assert.equal(res.status, 200)
  assert.equal(db.tables.warranty_registrations[0].before_photo_urls.length, 30)
})

test('the photo pickers say when a box is full instead of taking more than the form sends (R17)', async () => {
  const { photoCountProblem, MAX_FORM_PHOTOS } = await import('@/lib/storage/photo-types')
  assert.equal(MAX_FORM_PHOTOS, 30)
  assert.equal(photoCountProblem(29, 1), null)
  assert.equal(photoCountProblem(29, 2), 'Failed to generate upload URL')
  assert.equal(photoCountProblem(0, 31), 'Failed to generate upload URL')
})
