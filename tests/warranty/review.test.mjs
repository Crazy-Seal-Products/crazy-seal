// The warranty review (2026-12-08 meeting, migration 060): a registration is answered with "we
// received it, our team is reviewing it"; the certificate is emailed only when a reviewer approves
// it; a reviewer can ask for more, and the customer adds it on a signed page, which puts it back in
// the queue. Nothing here sends a real email: the fake mailer records them.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, post, runAfter, mail } from '../helpers.mjs'

process.env.PDF_SECRET = 'review-test-secret'
process.env.NEXT_PUBLIC_SITE_URL = 'https://crazyseal.com'
process.env.PORTAL_SESSION_SECRET = 'test-session-secret-that-is-long-enough-123'
process.env.PORTAL_ADMIN_USERS = 'amber@crazyseal.com|Amber Zep|salt:hash'

const { POST: register } = await import('@/app/api/warranty/register/route')
const { POST: moreInfo } = await import('@/app/api/warranty/more-info/route')
const { POST: notify } = await import('@/app/api/admin/warranty/notify/route')
const { startAdminSession } = await import('@/lib/portal/admin/auth')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')
const actions = await import('@/lib/portal/admin/warranty-actions')
const { countWaitingReviews, getRegistrations, queuePosition } = await import('@/lib/portal/admin/warranty')
const { verifyMoreInfoToken, moreInfoToken, certificateToken } = await import('@/lib/warranty/certificate')
const { certificateView } = await import('@/lib/warranty/certificate-view')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')
const { deliverDue } = await import('@/lib/outbox')

const TEAM = process.env.LEAD_NOTIFICATION_EMAIL || 'info@crazyseal.com'
const PHOTO = (n) => `https://media.crazyseal.com/user-uploads/warranty/${n}.jpg`
const LEGACY = '99999999-9999-4999-8999-999999999999'

async function world({ signedIn = true, review = true } = {}) {
  resetLocalRateLimits()
  clearAdminCache()
  const db = setup({
    tables: {
      warranty_registrations: [
        // Filed before the review began: 060 counted it approved, and kept what it was.
        { id: LEGACY, name: 'Old Timer', email: 'old@example.com', order_number: '#5001', status: 'approved', status_before_review: 'submitted', review_required: false, created_at: '2025-03-01T00:00:00Z', before_photo_urls: [PHOTO('old-b')], after_photo_urls: [PHOTO('old-a')], photo_urls: [PHOTO('old-b'), PHOTO('old-a')], source: 'web' },
      ],
      warranty_review_events: [],
      visitors: [],
      outbox: [],
      shopify_orders: [],
      shopify_customers: [],
      admin_access_log: [],
      admin_role_permissions: [],
      staff: [],
    },
    unique: { outbox: [['dedupe_key']] },
  })
  if (!review) delete db.functions.warranty_review_on
  if (signedIn) await startAdminSession({ email: 'amber@crazyseal.com', name: 'Amber Zep', role: 'developer', via: 'env' })
  return db
}

const form = (extra = {}) => ({
  name: 'Kelly Adams', email: 'kelly@example.com', phone: '555-0100', order_number: '9001', project_type: 'RV Roof', rv_length: '32',
  install_type: 'contractor', installer_name: 'Chase Stiver', installer_email: 'chase@roofs.example.com',
  before_photo_urls: [PHOTO('b1')], after_photo_urls: [PHOTO('a1')], rating: 5, experience_notes: 'Went on easily',
  warranty_consent: true, photo_display_consent: true, turnstile_token: 'ok', website: '', ...extra,
})

/** A new registration under review, its emails sent, the mailbox cleared. */
async function registered(db, extra) {
  const res = await post(register, '/api/warranty/register/', form(extra), { ip: `198.51.100.${Math.floor(Math.random() * 200) + 1}` })
  assert.equal(res.status, 200)
  await runAfter()
  globalThis.__cs.mail.length = 0
  return db.tables.warranty_registrations.at(-1)
}

/** What the customer's certificate link shows (the page renders this: src/app/print/warranty-certificate/[id]). */
const certificate = (id, t = certificateToken(id), staff = false) => certificateView(id, t, async () => staff)
const sendMore = (body, opts) => post(moreInfo, '/api/warranty/more-info/', body, opts)

test('a new registration gets only the "received" email, and its certificate link says it is being reviewed', async () => {
  const db = await world({ signedIn: false })
  const row = await (async () => {
    const res = await post(register, '/api/warranty/register/', form())
    assert.equal((await res.json()).pending_review, true)
    await runAfter()
    return db.tables.warranty_registrations.at(-1)
  })()
  assert.equal(row.status, 'submitted')
  assert.deepEqual(mail().map((m) => m.to).sort(), [TEAM, 'kelly@example.com'].sort())
  const customer = mail().find((m) => m.to === 'kelly@example.com')
  assert.match(customer.html, /Our warranty team is reviewing it/)
  assert.ok(!/24 hours|within|business days|shortly|soon/i.test(customer.html), 'no timeframe anywhere')
  assert.ok(!/warranty-certificate/.test(customer.html))
  // The customer's certificate link: a "being reviewed" page, not the certificate.
  const page = await certificate(row.id)
  assert.equal(page.kind, 'pending')
  assert.equal(page.needsMore, false)
  assert.equal((await certificate(row.id, certificateToken(row.id), true)).kind, 'certificate', 'staff see it, as a preview')
  assert.equal((await certificate(row.id, 'wrong')).kind, 'not_found')
  // A registration from before the review still opens.
  assert.equal((await certificate(LEGACY)).kind, 'certificate')
})

test('approving sends the official certificate email to the customer, a copy to the installer, and saves the classification with it', async () => {
  const db = await world()
  const row = await registered(db)
  const r = await actions.approveRegistration(row.id, { image_type: 'RV', reviews_for_marketing: 'Good Photos' })
  assert.equal(r.ok, true, r.error)
  assert.equal(row.status, 'approved')
  assert.equal(row.image_type, 'RV')
  assert.equal(row.reviews_for_marketing, 'Good Photos')
  assert.equal(row.reviewed_by_name, 'Amber Zep')
  assert.ok(row.approved_at)
  await runAfter()
  const customer = mail().find((m) => m.to === 'kelly@example.com')
  assert.equal(customer.subject, 'Your Crazy Seal 50-Year Warranty Is Approved')
  assert.match(customer.html, new RegExp(`/print/warranty-certificate/${row.id}/\\?t=[0-9a-f]{32}`))
  const installer = mail().find((m) => m.to === 'chase@roofs.example.com')
  assert.equal(installer.subject, 'Warranty approved for your Crazy Seal installation — Kelly Adams')
  assert.equal(mail().length, 2)
  // The certificate opens now.
  assert.equal((await certificate(row.id)).kind, 'certificate')
  // The timeline: who approved it, the classification, and its two emails.
  const approved = db.tables.warranty_review_events.find((e) => e.kind === 'approved')
  assert.equal(approved.actor_name, 'Amber Zep')
  assert.deepEqual(approved.detail.classification, { image_type: 'RV', reviews_for_marketing: 'Good Photos' })
  assert.equal(approved.detail.outbox_ids.length, 2)
  // Again: refused, nothing more sent.
  assert.equal((await actions.approveRegistration(row.id)).ok, false)
  await runAfter()
  assert.equal(mail().length, 2)
})

test('two reviewers approving at once send one certificate', async () => {
  const db = await world()
  const row = await registered(db)
  const results = await Promise.all([actions.approveRegistration(row.id), actions.approveRegistration(row.id)])
  assert.deepEqual(results.map((r) => r.ok).sort(), [false, true])
  await runAfter()
  assert.equal(mail().filter((m) => m.to === 'kelly@example.com').length, 1)
  assert.equal(db.tables.warranty_review_events.filter((e) => e.kind === 'approved').length, 1)
})

test('asking for more emails what is missing with a signed link; the customer adds photos from that page and it is back for review', async () => {
  const db = await world()
  const row = await registered(db)
  assert.equal((await actions.requestMoreInfo(row.id, { items: [] })).ok, false, 'something has to be asked for')
  assert.equal((await actions.requestMoreInfo(row.id, { items: ['other'] })).ok, false, 'Other needs a note')
  const r = await actions.requestMoreInfo(row.id, { items: ['before_photos', 'close_ups', 'bogus'], note: 'The before photo is blurry. Please send a few of the whole roof.' })
  assert.equal(r.ok, true, r.error)
  assert.equal(row.status, 'flagged')
  assert.deepEqual(row.info_request, { items: ['before_photos', 'close_ups'], note: 'The before photo is blurry. Please send a few of the whole roof.' })
  await runAfter()
  const ask = mail().find((m) => m.to === 'kelly@example.com')
  assert.equal(ask.subject, 'We Need a Little More for Your Crazy Seal Warranty')
  assert.match(ask.html, /Clear before photos that show the whole roof/)
  assert.match(ask.html, /The before photo is blurry/)
  assert.ok(!/warranty-certificate/.test(ask.html))
  assert.ok(mail().some((m) => m.to === 'chase@roofs.example.com'), 'the installer, who took the photos, gets it too')
  const link = ask.html.match(/href="https:\/\/crazyseal\.com(\/warranty\/more-info\/[^"]+)"/)[1].replace(/&amp;/g, '&')
  const t = new URL(link, 'https://crazyseal.com').searchParams.get('t')
  assert.ok(verifyMoreInfoToken(row.id, t))
  assert.notEqual(t, certificateToken(row.id), 'a different key from the certificate link')
  // The certificate link says what's missing and where to add it.
  const pending = await certificate(row.id)
  assert.equal(pending.kind, 'pending')
  assert.equal(pending.needsMore, true)
  assert.deepEqual(pending.asks.length, 2)
  assert.match(pending.moreInfoHref, /\/warranty\/more-info\//)
  globalThis.__cs.mail.length = 0

  // The add-photos page: a wrong key, another site, or nothing to add is refused.
  assert.equal((await sendMore({ id: row.id, t: certificateToken(row.id), before_photo_urls: [PHOTO('b2')] })).status, 404)
  assert.equal((await sendMore({ id: row.id, t, before_photo_urls: [PHOTO('b2')] }, { origin: 'https://evil.example' })).status, 403)
  assert.equal((await sendMore({ id: row.id, t, before_photo_urls: ['https://evil.example/x.jpg'] })).status, 400, 'a photo not on our host counts as none')
  const res = await sendMore({ id: row.id, t, before_photo_urls: [PHOTO('b2'), PHOTO('b3')], more_photo_urls: [PHOTO('m1')], details: 'Took these from the ladder.' })
  assert.equal(res.status, 200)
  assert.equal(row.status, 'resubmitted')
  assert.deepEqual(row.before_photo_urls, [PHOTO('b1'), PHOTO('b2'), PHOTO('b3')], 'added to, nothing replaced')
  assert.deepEqual(row.after_photo_urls, [PHOTO('a1')])
  assert.ok(row.photo_urls.includes(PHOTO('m1')))
  await runAfter()
  const staff = mail().find((m) => m.to === TEAM)
  assert.equal(staff.subject, 'Warranty Registration Updated — Kelly Adams')
  assert.match(staff.html, /2 before photos, 1 more photo, a note/)
  assert.equal(mail().length, 1, 'only staff hear about it')
  const back = db.tables.warranty_review_events.find((e) => e.kind === 'resubmitted')
  assert.equal(back.actor_type, 'customer')
  assert.equal(back.note, 'Took these from the ladder.')
  // Once it's sent, the link takes nothing more until someone asks again.
  assert.equal((await sendMore({ id: row.id, t, after_photo_urls: [PHOTO('a9')] })).status, 409)
  // Back in the queue as Resubmitted, and it can be approved from there.
  clearAdminCache()
  assert.equal(await countWaitingReviews(), 1)
  assert.equal((await actions.approveRegistration(row.id)).ok, true)
})

test('undo approval: only while the certificate email has not gone; once it has, the approval stands', async () => {
  const db = await world()
  const row = await registered(db)
  assert.equal((await actions.approveRegistration(row.id)).ok, true)
  // Its emails are still waiting (the request didn't get to deliver them).
  globalThis.__cs.after.length = 0
  const undo = await actions.undoApproval(row.id)
  assert.equal(undo.ok, true, undo.error)
  assert.equal(row.status, 'submitted')
  assert.ok(db.tables.outbox.filter((r) => r.topic.startsWith('warranty.approved')).every((r) => r.status === 'dismissed'))
  await deliverDue()
  assert.equal(mail().length, 0, 'the certificate email never goes')
  assert.equal((await certificate(row.id)).kind, 'pending')
  // Approved again, and this time the email goes: no undo.
  assert.equal((await actions.approveRegistration(row.id)).ok, true)
  await runAfter()
  assert.equal(mail().filter((m) => m.to === 'kelly@example.com').length, 1)
  const late = await actions.undoApproval(row.id)
  assert.equal(late.ok, false)
  assert.match(late.error, /already gone/)
  assert.equal(row.status, 'approved')
})

test('resend certificate: a reviewed one gets the approval again, one from before the review its old confirmation; not before approval', async () => {
  const db = await world()
  const row = await registered(db)
  assert.equal((await actions.resendCertificate(row.id)).ok, false, 'not approved yet')
  await actions.approveRegistration(row.id)
  await runAfter()
  globalThis.__cs.mail.length = 0
  assert.equal((await actions.resendCertificate(row.id)).ok, true)
  await runAfter()
  assert.deepEqual(mail().map((m) => m.subject).sort(), ['Warranty approved for your Crazy Seal installation — Kelly Adams', 'Your Crazy Seal 50-Year Warranty Is Approved'].sort())
  globalThis.__cs.mail.length = 0
  assert.equal((await actions.resendCertificate(LEGACY)).ok, true)
  await runAfter()
  assert.deepEqual(mail().map((m) => [m.to, m.subject]), [['old@example.com', 'Your Crazy Seal 50-Year Warranty Is Registered']])
  assert.equal(db.tables.warranty_review_events.filter((e) => e.kind === 'certificate_resent').length, 2)
})

test('a registration from before the review can’t be approved or sent a request: its certificate went out long ago', async () => {
  await world()
  assert.match((await actions.approveRegistration(LEGACY)).error, /before the review began/)
  assert.match((await actions.requestMoreInfo(LEGACY, { items: ['after_photos'] })).error, /before the review began/)
  await runAfter()
  assert.equal(mail().length, 0)
})

test('internal notes go on the timeline and nowhere else', async () => {
  const db = await world()
  const row = await registered(db)
  assert.equal((await actions.addInternalNote(row.id, '   ')).ok, false)
  assert.equal((await actions.addInternalNote(row.id, 'Called Kelly: more photos coming.')).ok, true)
  const note = db.tables.warranty_review_events.find((e) => e.kind === 'note')
  assert.equal(note.note, 'Called Kelly: more photos coming.')
  assert.equal(note.actor_name, 'Amber Zep')
  await runAfter()
  assert.equal(mail().length, 0)
})

test('sorting photos for marketing never approves a warranty or changes its status', async () => {
  const db = await world()
  const row = await registered(db)
  const r = await actions.classifyRegistration(row.id, { image_type: 'RV', reviews_for_marketing: 'Use For Marketing/Website', lucid_link: null, status: 'approved' })
  assert.equal(r.ok, true)
  assert.equal(row.status, 'submitted')
  assert.equal(row.reviews_for_marketing, 'Use For Marketing/Website')
  await runAfter()
  assert.equal(mail().length, 0)
  assert.equal(db.tables.outbox.filter((o) => o.topic === 'warranty.approved').length, 0)
})

test('the queue: oldest first in Needs review, the sidebar counts what is waiting, and old registrations sit in Approved', async () => {
  const db = await world()
  const first = await registered(db, { name: 'First In', email: 'first@example.com' })
  const second = await registered(db, { name: 'Second In', email: 'second@example.com' })
  first.created_at = '2026-12-01T00:00:00Z'
  second.created_at = '2026-12-05T00:00:00Z'
  clearAdminCache()
  const data = await getRegistrations({ queue: 'review', review: 'all', install: 'all', page: 1 })
  assert.deepEqual(data.rows.map((r) => r.name), ['First In', 'Second In'])
  assert.equal(data.firstId, first.id)
  assert.equal(data.queueCounts.review, 2)
  assert.equal(data.queueCounts.approved, 1, 'the old registration')
  assert.equal(await countWaitingReviews(), 2)
  const pos = await queuePosition(first.id, 'review')
  assert.deepEqual(pos, { index: 0, total: 2, prevId: null, nextId: second.id })
})

test('the old "resend confirmation" API refuses a registration that is not approved', async () => {
  const db = await world()
  const row = await registered(db)
  globalThis.__cs.headers = new Headers({ origin: 'https://crazyseal.com' })
  const res = await notify(new Request('https://crazyseal.com/api/admin/warranty/notify/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: row.id }) }))
  assert.equal(res.status, 400)
  assert.match((await res.json()).error, /isn’t approved yet/)
  await runAfter()
  assert.equal(mail().length, 0)
})

test('before migration 060: no review to do, every certificate opens, and the admin says the review is off', async () => {
  const db = await world({ review: false })
  db.tables.warranty_registrations.push({ id: '12121212-1212-4212-8212-121212121212', name: 'Pre Review', email: 'pre@example.com', status: 'submitted', created_at: '2026-12-01T00:00:00Z' })
  assert.equal((await certificate('12121212-1212-4212-8212-121212121212')).kind, 'certificate')
  const r = await actions.approveRegistration('12121212-1212-4212-8212-121212121212')
  assert.equal(r.ok, false)
  assert.match(r.error, /isn’t switched on yet/)
  clearAdminCache()
  const data = await getRegistrations({ queue: 'review', review: 'all', install: 'all', page: 1 })
  assert.equal(data.reviewOn, false)
  assert.equal(data.total, 2, 'everything is listed')
  assert.equal(await countWaitingReviews(), 0, 'nothing waits')
})

test('the add-photos link is its own signature, not the certificate’s', () => {
  const id = '13131313-1313-4313-8313-131313131313'
  assert.ok(verifyMoreInfoToken(id, moreInfoToken(id)))
  assert.ok(!verifyMoreInfoToken(id, certificateToken(id)))
  assert.ok(!verifyMoreInfoToken('14141414-1414-4414-8414-141414141414', moreInfoToken(id)))
})

test('undo is refused once anyone has the certificate: after a resend, after an "email me my certificate", or when the approval email is gone', async () => {
  const db = await world()
  // The approval's email dies (a bad address); staff fix it and resend, which goes.
  let row = await registered(db)
  assert.equal((await actions.approveRegistration(row.id)).ok, true)
  globalThis.__cs.after.length = 0
  for (const r of db.tables.outbox.filter((o) => o.topic.startsWith('warranty.approved'))) r.status = 'dead'
  assert.equal((await actions.resendCertificate(row.id)).ok, true)
  await runAfter()
  assert.ok(mail().some((m) => m.to === 'kelly@example.com' && /Approved/.test(m.subject)))
  let undo = await actions.undoApproval(row.id)
  assert.equal(undo.ok, false)
  assert.match(undo.error, /already gone out/)
  assert.equal(row.status, 'approved')

  // The approval email waits for a retry, but the customer asked the website for their certificate meanwhile.
  globalThis.__cs.mail.length = 0
  row = await registered(db, { email: 'second@example.com' })
  assert.equal((await actions.approveRegistration(row.id)).ok, true)
  globalThis.__cs.after.length = 0
  const { sendCertificateLinks } = await import('@/lib/warranty/certificate-request')
  assert.equal(await sendCertificateLinks({ email: 'second@example.com' }), 1)
  assert.ok(mail().some((m) => m.to === 'second@example.com' && m.subject === 'Your Crazy Seal warranty certificate'))
  undo = await actions.undoApproval(row.id)
  assert.equal(undo.ok, false)
  assert.match(undo.error, /already gone out/)

  // An old approval whose email the outbox has since deleted (sent ones go after 30 days).
  row = await registered(db, { email: 'third@example.com' })
  assert.equal((await actions.approveRegistration(row.id)).ok, true)
  globalThis.__cs.after.length = 0
  const ids = db.tables.warranty_review_events.findLast((e) => e.kind === 'approved' && e.registration_id === row.id).detail.outbox_ids
  db.tables.outbox = db.tables.outbox.filter((o) => !ids.includes(o.id))
  assert.equal((await actions.undoApproval(row.id)).ok, false)
  // The step itself refuses it too, whatever the page thought.
  const { reviewStep } = await import('@/lib/warranty/review')
  const step = await reviewStep({ id: row.id, from: ['approved'], patch: { status: 'submitted' }, cancel: ids })
  assert.deepEqual([step.ok, step.reason], [false, 'sent'])
  assert.equal(row.status, 'approved')
})

test('a registration from before the review left at Flagged (an old admin wrote it) still opens its certificate and counts as Approved', async () => {
  const db = await world()
  const legacy = db.tables.warranty_registrations.find((r) => r.id === LEGACY)
  legacy.status = 'flagged'
  assert.equal((await certificate(LEGACY)).kind, 'certificate')
  clearAdminCache()
  const data = await getRegistrations({ queue: 'approved', review: 'all', install: 'all', page: 1 })
  assert.ok(data.rows.some((r) => r.id === LEGACY))
  assert.equal(data.queueCounts.info, 0, 'not waiting on the customer')
})

test('a corrected order number sent from the add-photos page is looked up again', async () => {
  const db = await world()
  db.tables.shopify_orders.push({ shopify_id: 'gid://shopify/Order/77', name: '#9777', email: 'kelly@example.com', customer_email: null, test: false, cancelled_at: null, deleted_at: null })
  const row = await registered(db, { order_number: '1' })
  assert.equal((await actions.requestMoreInfo(row.id, { items: ['order_number'] })).ok, true)
  const res = await sendMore({ id: row.id, t: moreInfoToken(row.id), order_number: '9777' })
  assert.equal(res.status, 200)
  assert.equal(row.order_number, '9777')
  assert.equal(row.order_check, 'matched')
  assert.equal(row.order_shopify_id, 'gid://shopify/Order/77')
})

test('approve saves the Lucid link with the classification; undo is refused while a certificate-link email is still waiting to go', async () => {
  const db = await world()
  const row = await registered(db)
  const bad = await actions.approveRegistration(row.id, { lucid_link: 'not a link' })
  assert.deepEqual([bad.ok, bad.error], [false, 'Lucid link must start with http'])
  assert.equal(row.status, 'submitted')
  assert.equal((await actions.approveRegistration(row.id, { image_type: 'RV', reviews_for_marketing: 'Good Photos', lucid_link: 'https://lucid.app/folder/1' })).ok, true)
  assert.equal(row.lucid_link, 'https://lucid.app/folder/1')
  globalThis.__cs.after.length = 0
  // Gmail is down: the approval email and the customer's own certificate request both wait.
  globalThis.__cs.mailFails = 'ECONNRESET'
  const { sendCertificateLinks } = await import('@/lib/warranty/certificate-request')
  await sendCertificateLinks({ email: 'kelly@example.com' })
  assert.ok(db.tables.outbox.some((o) => o.topic === 'warranty.certificate_link' && o.status === 'pending'))
  const undo = await actions.undoApproval(row.id)
  assert.equal(undo.ok, false)
  assert.match(undo.error, /already gone out/)
  globalThis.__cs.mailFails = false
})

test('undo is refused when the approval email was already tried once (a timed-out send may still have arrived)', async () => {
  const db = await world()
  const row = await registered(db)
  assert.equal((await actions.approveRegistration(row.id)).ok, true)
  globalThis.__cs.after.length = 0
  for (const r of db.tables.outbox.filter((o) => o.topic.startsWith('warranty.approved'))) Object.assign(r, { attempts: 1, last_error: 'Greeting never received' })
  const undo = await actions.undoApproval(row.id)
  assert.equal(undo.ok, false)
  assert.equal(row.status, 'approved')
})

test('Not approved: no email, out of the queue into its own tab, and the customer’s links say to call', async () => {
  const db = await world()
  const row = await registered(db)
  assert.equal((await actions.markNotApproved(row.id, { reason: '' })).ok, false, 'a reason is required')
  assert.equal((await actions.markNotApproved(row.id, { reason: 'other' })).ok, false, 'Other needs a note')
  const r = await actions.markNotApproved(row.id, { reason: 'repair', note: 'A patch on one seam, not a full coating.' })
  assert.equal(r.ok, true, r.error)
  assert.equal(row.status, 'not_approved')
  assert.deepEqual(row.not_approved_reason, { reason: 'repair', note: 'A patch on one seam, not a full coating.' })
  assert.ok(row.not_approved_at)
  assert.equal(row.reviewed_by_name, 'Amber Zep')
  await runAfter()
  // Nobody is emailed: the sales rep tells the customer.
  assert.equal(mail().length, 0)
  assert.deepEqual(db.tables.outbox.map((o) => o.topic).sort(), ['warranty.notification', 'warranty.received'])
  const ev = db.tables.warranty_review_events.find((e) => e.kind === 'not_approved')
  assert.equal(ev.detail.reason, 'repair')
  assert.equal(ev.detail.from, 'submitted')
  assert.equal(ev.note, 'A patch on one seam, not a full coating.')
  assert.equal((await actions.markNotApproved(row.id, { reason: 'duplicate' })).ok, false, 'already marked')

  // Out of the queue and the sidebar count, into its own tab.
  clearAdminCache()
  assert.equal(await countWaitingReviews(), 0)
  const tab = await getRegistrations({ queue: 'not_approved', review: 'all', install: 'all', page: 1 })
  assert.deepEqual(tab.rows.map((x) => x.id), [row.id])
  assert.equal(tab.queueCounts.review, 0)
  assert.equal(tab.queueCounts.not_approved, 1)
  assert.equal(tab.summary.notApproved, 1)

  // The certificate link says it couldn't be approved (no reason given), and nothing can be added.
  const page = await certificate(row.id)
  assert.equal(page.kind, 'pending')
  assert.equal(page.notApproved, true)
  assert.equal(page.needsMore, false)
  assert.equal(page.moreInfoHref, null)
  const res = await sendMore({ id: row.id, t: moreInfoToken(row.id), details: 'More photos coming' })
  assert.equal(res.status, 409)
  assert.equal(row.status, 'not_approved')
  // "Email me my certificate" doesn't mention it: an address with nothing else gets no email.
  const { sendCertificateLinks } = await import('@/lib/warranty/certificate-request')
  assert.equal(await sendCertificateLinks({ email: 'kelly@example.com' }), 0)
  await runAfter()
  assert.equal(mail().length, 0)
})

test('Not approved can be put back where it was, or approved later', async () => {
  const db = await world()
  const row = await registered(db)
  assert.equal((await actions.reopenRegistration(row.id)).ok, false, 'only a Not approved one')
  // From Needs review, back to Needs review.
  assert.equal((await actions.markNotApproved(row.id, { reason: 'junk' })).ok, true)
  const back = await actions.reopenRegistration(row.id)
  assert.equal(back.ok, true, back.error)
  assert.equal(row.status, 'submitted')
  assert.equal(db.tables.warranty_review_events.at(-1).kind, 'reopened')
  // From Needs more info, back to Needs more info: the customer's add-photos link works again.
  assert.equal((await actions.requestMoreInfo(row.id, { items: ['after_photos'] })).ok, true)
  await runAfter()
  globalThis.__cs.mail.length = 0
  assert.equal((await actions.markNotApproved(row.id, { reason: 'other', note: 'Customer stopped answering.' })).ok, true)
  assert.equal((await actions.reopenRegistration(row.id)).ok, true)
  assert.equal(row.status, 'flagged')
  assert.equal((await certificate(row.id)).needsMore, true)
  await runAfter()
  assert.equal(mail().length, 0, 'putting it back emails nobody')
  // Approved straight from Not approved: the certificate goes out as usual.
  assert.equal((await actions.markNotApproved(row.id, { reason: 'not_eligible' })).ok, true)
  const ok = await actions.approveRegistration(row.id)
  assert.equal(ok.ok, true, ok.error)
  assert.equal(row.status, 'approved')
  await runAfter()
  assert.deepEqual(mail().map((m) => m.to).sort(), ['chase@roofs.example.com', 'kelly@example.com'])
  assert.equal((await actions.markNotApproved(row.id, { reason: 'junk' })).ok, false, 'not once it is approved')
})

test('approving a warranty a contractor filed in the portal sends the contractor a copy', async () => {
  const db = await world()
  const id = '34343434-3434-4434-8434-343434343434'
  db.tables.warranty_registrations.push({
    id, name: 'Dana Owner', email: 'dana@example.com', order_number: '#7001', status: 'submitted', review_required: true, source: 'portal',
    install_type: 'contractor', installer_name: 'Rita Crew', installer_email: 'rita@crew.example.com', created_at: '2026-12-09T00:00:00Z',
    before_photo_urls: [PHOTO('pb')], after_photo_urls: [PHOTO('pa')], photo_urls: [PHOTO('pb'), PHOTO('pa')],
  })
  const r = await actions.approveRegistration(id)
  assert.equal(r.ok, true, r.error)
  assert.match(r.message, /and the installer/)
  await runAfter()
  const copy = mail().find((m) => m.to === 'rita@crew.example.com')
  assert.equal(copy.subject, 'Warranty approved for your Crazy Seal installation — Dana Owner')
  assert.match(copy.html, /, on a project you installed, has been approved/)
  assert.match(copy.html, /under Warranties in your Crazy Seal portal/, 'a portal contractor is pointed at the portal')
  assert.ok(!/Professional Partner program/.test(copy.html), 'not pitched the partner program they are already in')
  assert.match(copy.html, new RegExp(`/print/warranty-certificate/${id}/`))
  assert.ok(mail().some((m) => m.to === 'dana@example.com'))
  // Resending the certificate sends the contractor's copy again too.
  globalThis.__cs.mail.length = 0
  assert.equal((await actions.resendCertificate(id)).ok, true)
  await runAfter()
  assert.deepEqual(mail().map((m) => m.to).sort(), ['dana@example.com', 'rita@crew.example.com'])
})

test('Sales reps start with Warranties and Projects (they review warranties), still without Pricing', async () => {
  const { DEFAULT_PERMISSIONS } = await import('@/lib/portal/admin/sections')
  const { sectionsForRole } = await import('@/lib/portal/admin/permissions')
  for (const s of ['warranties', 'projects', 'quotes', 'view_as']) assert.ok(DEFAULT_PERMISSIONS.sales_rep.includes(s), s)
  assert.ok(!DEFAULT_PERMISSIONS.sales_rep.includes('pricing'))
  await world()
  assert.ok((await sectionsForRole('sales_rep')).includes('warranties'), 'with nothing saved on Users & roles')
})

test('undoing an approval made from Not approved puts it back in Not approved', async () => {
  const db = await world()
  const row = await registered(db)
  assert.equal((await actions.markNotApproved(row.id, { reason: 'repair' })).ok, true)
  assert.equal((await actions.approveRegistration(row.id)).ok, true)
  globalThis.__cs.after.length = 0 // the certificate email hasn't gone yet
  const undo = await actions.undoApproval(row.id)
  assert.equal(undo.ok, true, undo.error)
  assert.equal(row.status, 'not_approved')
  assert.equal(db.tables.warranty_review_events.at(-1).detail.back_to, 'not_approved')
})

test('Not approved takes back a request for more that has not gone yet', async () => {
  const db = await world()
  const row = await registered(db)
  globalThis.__cs.mailFails = 'ECONNRESET'
  assert.equal((await actions.requestMoreInfo(row.id, { items: ['after_photos'] })).ok, true)
  await runAfter()
  globalThis.__cs.mailFails = false
  const asks = db.tables.outbox.filter((o) => o.topic.startsWith('warranty.info_request'))
  assert.equal(asks.length, 2)
  assert.ok(asks.every((o) => o.status === 'pending'), 'waiting for a retry')
  assert.equal((await actions.markNotApproved(row.id, { reason: 'duplicate' })).ok, true)
  assert.ok(asks.every((o) => o.status === 'dismissed'), JSON.stringify(asks.map((o) => o.status)))
  for (const o of asks) o.next_attempt_at = new Date(0).toISOString()
  await deliverDue()
  assert.equal(mail().length, 0, 'the retry never asks the customer for photos')
})

test('an order with a turned-down duplicate still shows the approved certificate in the portal', async () => {
  const { registrationForOrder } = await import('@/lib/contractor/warranties')
  const reg = (id, status, createdAt, certificateUrl = null) => ({ id, name: 'Dana', email: null, orderNumber: '#1234', status, createdAt, source: 'portal', project: null, filedBy: null, certificateUrl, moreInfoUrl: null })
  const approved = reg('a', 'approved', '2026-12-01T00:00:00Z', 'https://crazyseal.com/print/warranty-certificate/a/?t=x')
  const duplicate = reg('b', 'not_approved', '2026-12-02T00:00:00Z')
  const pending = reg('c', 'submitted', '2026-12-03T00:00:00Z')
  // Newest first, as the portal lists them.
  assert.equal(registrationForOrder('#1234', [duplicate, approved])?.id, 'a')
  assert.equal(registrationForOrder('1234', [pending, duplicate])?.id, 'c', 'one in review over one turned down')
  assert.equal(registrationForOrder('#1234', [duplicate])?.id, 'b')
  assert.equal(registrationForOrder('#9999', [approved]), null)
})
