// The contractor portal's warranty forms (/api/portal/warranty/register and /claim): a signed-in
// account files for a customer. Who may file, what is saved under which company, what is emailed
// (through the outbox), and what a signed-in account still can't do.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, post, runAfter, mail, json } from '../helpers.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'publishable'
process.env.PDF_SECRET = 'test-pdf-secret'
process.env.LEAD_NOTIFICATION_EMAIL = 'staff@crazyseal.com'
process.env.GMAIL_CLIENT_ID = 'id'
process.env.GMAIL_CLIENT_SECRET = 'secret'
process.env.GMAIL_REFRESH_TOKEN = 'token'
process.env.SHOPIFY_STORE_DOMAIN = 'cs-test.myshopify.com'
process.env.SHOPIFY_CLIENT_ID = 'id'
process.env.SHOPIFY_CLIENT_SECRET = 'secret'

const { POST: register } = await import('@/app/api/portal/warranty/register/route')
const { POST: claim } = await import('@/app/api/portal/warranty/claim/route')
const { createSession } = await import('@/lib/pro/auth')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')

const US = '11111111-1111-4111-8111-111111111111'
const THEM = '22222222-2222-4222-8222-222222222222'
const PROJECT = '33333333-3333-4333-8333-333333333333'
const THEIR_PROJECT = '44444444-4444-4444-8444-444444444444'
const PHOTO = (n) => `https://media.crazyseal.com/user-uploads/warranty/17000000000${n}-abcdef12.jpg`

const FORM = {
  name: 'Lee Owner',
  email: 'Lee.Owner@Example.com',
  phone: '555-0100',
  order_number: '4412',
  before_photo_urls: [PHOTO(1)],
  after_photo_urls: [PHOTO(2)],
  rating: 5,
  warranty_consent: true,
}

/** Shopify, as far as these routes ask: a token, and no customer for the account's email. */
const shopify = (url) => {
  if (url.includes('/admin/oauth/access_token')) return json({ access_token: 'shpat_test', expires_in: 86399 })
  if (url.includes('cs-test.myshopify.com')) return json({ data: { customers: { nodes: [] } } })
}

/** A company with an owner and a sales rep, and another company; `as` is who is signed in. */
async function world({ as = 'pro-owner', tables = {} } = {}) {
  resetLocalRateLimits()
  const db = setup({
    fetch: shopify,
    unique: { warranty_registrations: [['project_id']] },
    tables: {
      pro_users: [
        { id: 'pro-owner', email: 'chase@roadsiderv.com', display_name: 'Chase Stiver', shopify_customer_id: null },
        { id: 'pro-rep', email: 'rep@roadsiderv.com', display_name: 'Riley Rep', shopify_customer_id: null },
      ],
      pro_sessions: [],
      contractors: [
        { id: US, name: 'Roadside RV Repair', company_name: 'Roadside RV Repair', email: 'office@roadsiderv.com', phone: '205-555-0101', status: 'active' },
        { id: THEM, name: 'Gulf Coast Roofing', company_name: 'Gulf Coast Roofing', email: 'office@gulfcoast.com', status: 'active' },
      ],
      contractor_members: [
        { pro_user_id: 'pro-owner', contractor_id: US, role: 'owner', status: 'active' },
        { pro_user_id: 'pro-rep', contractor_id: US, role: 'sales_rep', status: 'active' },
      ],
      contractor_projects: [
        { id: PROJECT, contractor_id: US, name: 'Carter fifth wheel', deleted_at: null },
        { id: THEIR_PROJECT, contractor_id: THEM, name: 'Their warehouse', deleted_at: null },
      ],
      contractor_project_orders: [],
      contractor_activity: [],
      media_assets: [],
      shopify_customers: [],
      shopify_orders: [],
      quotes: [],
      warranty_registrations: [],
      warranty_claims: [],
      outbox: [],
      ...tables,
    },
  })
  if (as) globalThis.__cs.cookies.set('cs_pro_session', await createSession(as))
  return db
}

test('the owner registers a warranty for a customer: saved for the company, and the customer and staff are emailed', async () => {
  const db = await world()
  const res = await post(register, '/api/portal/warranty/register/', { ...FORM, project_id: PROJECT })
  assert.equal(res.status, 200)
  const body = await res.json()
  const row = db.tables.warranty_registrations[0]
  assert.equal(body.id, row.id)
  assert.equal(row.contractor_id, US)
  assert.equal(row.project_id, PROJECT)
  assert.equal(row.filed_by_pro_user_id, 'pro-owner')
  assert.equal(row.source, 'portal')
  assert.equal(row.email, 'lee.owner@example.com')
  assert.deepEqual(row.before_photo_urls, [PHOTO(1)])
  // Under the warranty review: Needs review, and no certificate until Crazy Seal approves it.
  assert.equal(row.status, 'submitted')
  assert.equal(row.review_required, true)
  assert.equal(body.pending_review, true)
  assert.equal(body.certificate_url, undefined)
  // Queued before the answer, sent after it.
  assert.equal(mail().length, 0)
  assert.equal(db.tables.outbox.length, 2)
  await runAfter()
  assert.deepEqual(mail().map((m) => m.to).sort(), ['lee.owner@example.com', 'staff@crazyseal.com'])
  const owner = mail().find((m) => m.to === 'lee.owner@example.com')
  assert.equal(owner.subject, 'We Received Your Crazy Seal Warranty Registration')
  assert.ok(!/warranty-certificate/.test(owner.html), 'no certificate link before approval')
  assert.ok(db.tables.outbox.every((r) => r.status === 'sent'))
  assert.equal(db.tables.contractor_activity.length, 1)
  // The timeline starts with it: filed through the portal, by whom, and the emails it queued.
  const [first] = db.tables.warranty_review_events
  assert.equal(first.kind, 'submitted')
  assert.equal(first.detail.source, 'portal')
  assert.equal(first.detail.emails.length, 2)
})

test('before migration 060, a portal registration goes the old way: the owner gets their certificate at once', async () => {
  const db = await world()
  delete db.functions.warranty_review_on
  const res = await post(register, '/api/portal/warranty/register/', { ...FORM, project_id: PROJECT })
  const body = await res.json()
  const row = db.tables.warranty_registrations[0]
  assert.match(body.certificate_url, new RegExp(`/print/warranty-certificate/${row.id}/\\?t=[0-9a-f]{32}$`))
  await runAfter()
  assert.ok(mail().some((m) => m.to === 'lee.owner@example.com' && /View Your Warranty Certificate/.test(m.html)))
})

test('signed out, or from another origin, nothing is saved', async () => {
  let db = await world({ as: null })
  assert.equal((await post(register, '/api/portal/warranty/register/', FORM)).status, 403)
  assert.equal((await post(claim, '/api/portal/warranty/claim/', { ...FORM, failure_description: 'Leak' })).status, 403)
  assert.equal(db.tables.warranty_registrations.length + db.tables.warranty_claims.length, 0)

  db = await world()
  for (const origin of ['https://evil.example', 'https://media.crazyseal.com', 'null']) {
    assert.equal((await post(register, '/api/portal/warranty/register/', FORM, { origin })).status, 403, origin)
    assert.equal((await post(claim, '/api/portal/warranty/claim/', { ...FORM, failure_description: 'Leak' }, { origin })).status, 403, origin)
  }
  assert.equal(db.tables.warranty_registrations.length + db.tables.warranty_claims.length, 0)
  assert.equal(db.tables.outbox.length, 0)
})

test('a role that can’t edit warranties is refused, and so is a role the code doesn’t know', async () => {
  let db = await world({ as: 'pro-rep' })
  assert.equal((await post(register, '/api/portal/warranty/register/', FORM)).status, 403)
  assert.equal((await post(claim, '/api/portal/warranty/claim/', { ...FORM, failure_description: 'Leak' })).status, 403)
  assert.equal(db.tables.warranty_registrations.length + db.tables.warranty_claims.length, 0)

  db = await world({ as: 'pro-rep' })
  db.tables.contractor_members.find((m) => m.pro_user_id === 'pro-rep').role = 'something_new'
  assert.equal((await post(register, '/api/portal/warranty/register/', FORM)).status, 403)
  assert.equal(db.tables.warranty_registrations.length, 0)
})

test('when the company has orders on record, the job’s order has to be one of them', async () => {
  const customer = 'gid://shopify/Customer/77'
  const db = await world()
  db.tables.contractors.find((c) => c.id === US).shopify_customer_ids = [customer]
  db.tables.shopify_orders.push(
    { shopify_id: 'gid://shopify/Order/1', name: '#4412', customer_shopify_id: customer, deleted_at: null, test: false, shopify_created_at: '2026-10-01T00:00:00Z', shopify_order_line_items: [] },
    { shopify_id: 'gid://shopify/Order/2', name: '#9999', customer_shopify_id: 'gid://shopify/Customer/someone-else', deleted_at: null, test: false, shopify_created_at: '2026-10-02T00:00:00Z', shopify_order_line_items: [] },
  )
  // Another customer's order number: refused, nothing saved or emailed.
  let res = await post(register, '/api/portal/warranty/register/', { ...FORM, order_number: '9999' })
  assert.equal(res.status, 400)
  assert.match((await res.json()).error, /isn’t one of your company’s orders/)
  assert.equal(db.tables.warranty_registrations.length, 0)
  assert.equal(db.tables.outbox.length, 0)
  // Their own, typed with or without the #.
  assert.equal((await post(register, '/api/portal/warranty/register/', { ...FORM, order_number: '4412' })).status, 200)
  assert.equal((await post(register, '/api/portal/warranty/register/', { ...FORM, order_number: '#4412' })).status, 200)
})

test('photos have to be files on our own media host, for a signed-in account too', async () => {
  const db = await world()
  // Only links to somewhere else: nothing left, so it is refused like a form with no photos.
  let res = await post(register, '/api/portal/warranty/register/', { ...FORM, before_photo_urls: ['https://evil.example/a.jpg'], after_photo_urls: ['https://evil.example/b.jpg'] })
  assert.equal(res.status, 400)
  // Mixed: ours are kept, the rest dropped, and none of it reaches the emails.
  res = await post(register, '/api/portal/warranty/register/', {
    ...FORM,
    before_photo_urls: [PHOTO(1), 'https://evil.example/a.jpg', 'javascript:alert(1)', 'http://media.crazyseal.com/plain-http.jpg'],
    after_photo_urls: [PHOTO(2), 'https://media.crazyseal.com.evil.example/b.jpg'],
  })
  assert.equal(res.status, 200)
  const row = db.tables.warranty_registrations[0]
  assert.deepEqual(row.before_photo_urls, [PHOTO(1)])
  assert.deepEqual(row.after_photo_urls, [PHOTO(2)])
  await runAfter()
  assert.ok(mail().every((m) => !m.html.includes('evil.example') && !m.html.includes('javascript:')))

  res = await post(claim, '/api/portal/warranty/claim/', { ...FORM, failure_description: 'Seam lifting', photo_urls: [PHOTO(3), 'https://evil.example/c.jpg'] })
  assert.equal(res.status, 200)
  assert.deepEqual(db.tables.warranty_claims[0].photo_urls, [PHOTO(3)])
})

test('another company’s project can’t be filed against, and a project has one registration', async () => {
  const db = await world()
  let res = await post(register, '/api/portal/warranty/register/', { ...FORM, project_id: THEIR_PROJECT })
  assert.equal(res.status, 400)
  assert.equal(db.tables.warranty_registrations.length, 0)
  res = await post(claim, '/api/portal/warranty/claim/', { ...FORM, failure_description: 'Leak', project_id: THEIR_PROJECT })
  assert.equal(res.status, 400)
  assert.equal(db.tables.warranty_claims.length, 0)

  assert.equal((await post(register, '/api/portal/warranty/register/', { ...FORM, project_id: PROJECT })).status, 200)
  res = await post(register, '/api/portal/warranty/register/', { ...FORM, project_id: PROJECT })
  assert.equal(res.status, 409)
  assert.equal(db.tables.warranty_registrations.length, 1)
})

test('the form needs a name, one email address, an order number, photos and consent', async () => {
  const db = await world()
  for (const bad of [
    { name: '' },
    { email: 'a@x.com, b@y.com' },
    { email: 'not-an-email' },
    { order_number: '' },
    { before_photo_urls: [] },
    { after_photo_urls: 'x' },
    { warranty_consent: 'yes' },
  ]) {
    assert.equal((await post(register, '/api/portal/warranty/register/', { ...FORM, ...bad })).status, 400, JSON.stringify(bad))
  }
  assert.equal((await post(register, '/api/portal/warranty/register/', 'not json')).status, 400)
  assert.equal((await post(claim, '/api/portal/warranty/claim/', { ...FORM, failure_description: '' })).status, 400)
  assert.equal((await post(claim, '/api/portal/warranty/claim/', { ...FORM, email: 'a@x.com;b@y.com', failure_description: 'Leak' })).status, 400)
  assert.equal(db.tables.warranty_registrations.length + db.tables.warranty_claims.length, 0)
  assert.equal(db.tables.outbox.length, 0)
})

test('a claim is tied to the project’s registration and both emails are queued', async () => {
  const db = await world({
    tables: { warranty_registrations: [{ id: 'reg-1', project_id: PROJECT, contractor_id: US, order_number: '#4412', name: 'Lee Owner', email: 'lee.owner@example.com', created_at: '2026-10-01' }] },
  })
  const res = await post(claim, '/api/portal/warranty/claim/', { ...FORM, failure_description: 'Seam lifting <img src=x onerror=alert(1)>', project_id: PROJECT, photo_urls: [PHOTO(3)] })
  assert.equal(res.status, 200)
  const row = db.tables.warranty_claims[0]
  assert.equal(row.warranty_registration_id, 'reg-1')
  assert.equal(row.contractor_id, US)
  assert.equal(row.source, 'portal')
  await runAfter()
  assert.deepEqual(mail().map((m) => m.to).sort(), ['lee.owner@example.com', 'staff@crazyseal.com'])
  // What the contractor typed is text in the emails, never markup.
  assert.ok(mail().every((m) => !m.html.includes('<img src=x')))
})

test('Gmail down: the registration is saved and answered, and the emails go on a later run', async () => {
  const db = await world()
  globalThis.__cs.mailFails = true
  const quiet = console.error
  console.error = () => {}
  try {
    const res = await post(register, '/api/portal/warranty/register/', FORM)
    assert.equal(res.status, 200)
    await runAfter()
  } finally {
    console.error = quiet
  }
  assert.equal(db.tables.warranty_registrations.length, 1)
  assert.equal(mail().length, 0)
  assert.ok(db.tables.outbox.every((r) => r.status === 'pending' && r.attempts === 1 && r.last_error))
})

test('one account can only send so many warranty emails in a day', async () => {
  const db = await world()
  for (let i = 0; i < 40; i++) {
    const res = await post(claim, '/api/portal/warranty/claim/', { ...FORM, failure_description: `Leak ${i}` })
    assert.equal(res.status, 200, `claim ${i}`)
  }
  // Registrations and claims share the cap: each one emails an address the account typed.
  assert.equal((await post(claim, '/api/portal/warranty/claim/', { ...FORM, failure_description: 'One more' })).status, 429)
  assert.equal((await post(register, '/api/portal/warranty/register/', FORM)).status, 429)
  assert.equal(db.tables.warranty_claims.length, 40)
  assert.equal(db.tables.warranty_registrations.length, 0)
})
