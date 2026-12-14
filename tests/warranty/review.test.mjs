// The warranty review (2026-12-08 meeting, migration 060; the owner's decisions of 2026-12-13 and
// 2026-12-14): a registration is answered with "we received it, our team is reviewing it"; the
// certificate is emailed only when a reviewer approves it; a reviewer can ask for more, and the
// customer adds it on a signed page, which puts it back in the queue; or marks it Doesn't qualify
// with a typed reason, saved as a staff note, emailing nobody. A registration from before the review
// is reviewed too, but emails nobody. Nothing here sends a real email: the fake mailer records them.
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
const { countWaitingReviews, getRegistrations, nextToReview } = await import('@/lib/portal/admin/warranty')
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
        // Filed before the review began, and approved then (060 leaves it as it was).
        { id: LEGACY, name: 'Old Timer', email: 'old@example.com', order_number: '#5001', status: 'approved', review_required: false, created_at: '2025-03-01T00:00:00Z', before_photo_urls: [PHOTO('old-b')], after_photo_urls: [PHOTO('old-a')], photo_urls: [PHOTO('old-b'), PHOTO('old-a')], source: 'web' },
      ],
      warranty_review_events: [],
      staff_notes: [],
      contractors: [],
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

test('approving sends the official certificate email to the customer and a copy to the installer; nothing is sorted for marketing', async () => {
  const db = await world()
  const row = await registered(db)
  const r = await actions.approveRegistration(row.id)
  assert.equal(r.ok, true, r.error)
  assert.equal(row.status, 'approved')
  assert.equal(row.image_type ?? null, null, 'no marketing sorting (2026-12-13)')
  assert.equal(row.reviews_for_marketing ?? null, null)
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
  // The timeline: who approved it, and its two emails.
  const approved = db.tables.warranty_review_events.find((e) => e.kind === 'approved')
  assert.equal(approved.actor_name, 'Amber Zep')
  assert.equal(approved.detail.classification, undefined)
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

test('a registration from before the review is reviewed too, but emails nobody, and can’t be asked for more', async () => {
  const db = await world()
  const OLD = '15151515-1515-4515-8515-151515151515'
  db.tables.warranty_registrations.push({ id: OLD, name: 'Still Waiting', email: 'wait@example.com', order_number: '#5002', status: 'submitted', review_required: false, created_at: '2026-11-01T00:00:00Z', source: 'web' })
  const old = db.tables.warranty_registrations.at(-1)
  // To review, and its certificate (emailed when it came in) still opens.
  assert.equal((await certificate(OLD)).kind, 'certificate')
  clearAdminCache()
  assert.equal(await countWaitingReviews(), 1)
  assert.match((await actions.requestMoreInfo(OLD, { items: ['after_photos'] })).error, /before the review began/)
  const r = await actions.approveRegistration(OLD)
  assert.equal(r.ok, true, r.error)
  assert.match(r.message, /nothing was sent/)
  assert.equal(old.status, 'approved')
  assert.equal(db.tables.warranty_review_events.findLast((e) => e.registration_id === OLD).detail.before_review, true)
  // Undo puts it back in To review, with nothing to take back.
  assert.equal((await actions.undoApproval(OLD)).ok, true)
  assert.equal(old.status, 'submitted')
  // Doesn't qualify: the reason saved as a staff note first; its certificate link stops opening.
  assert.equal((await actions.markNotApproved(OLD, 'A duplicate of #5001')).ok, true)
  assert.equal(old.status, 'not_approved')
  assert.equal(db.tables.staff_notes.at(-1).body, 'Doesn’t qualify: A duplicate of #5001')
  const page = await certificate(OLD)
  assert.deepEqual([page.kind, page.notApproved], ['pending', true])
  // Put back, then approved: still nobody emailed.
  assert.equal((await actions.reopenRegistration(OLD)).ok, true)
  assert.equal(old.status, 'submitted')
  await runAfter()
  assert.equal(mail().length, 0)
  assert.equal(db.tables.outbox.length, 0)
})

test('Doesn’t qualify needs a typed reason, saved as a staff note before the status changes', async () => {
  const db = await world()
  const row = await registered(db)
  assert.deepEqual(await actions.markNotApproved(row.id, '   '), { ok: false, error: 'Say why it doesn’t qualify.' })
  assert.equal(row.status, 'submitted')
  assert.equal(db.tables.staff_notes.length, 0)
  // The status can't change (someone else moved it): the note is taken back.
  row.status = 'approved'
  assert.equal((await actions.markNotApproved(row.id, 'A repair')).ok, false)
  row.status = 'submitted'
  assert.equal(db.tables.staff_notes.length, 0, 'no note without the status')
  assert.equal((await actions.markNotApproved(row.id, 'A repair, not a full coating')).ok, true)
  const [note] = db.tables.staff_notes
  assert.deepEqual([note.record_type, note.record_id, note.body, note.author_email, note.source], ['warranty', row.id, 'Doesn’t qualify: A repair, not a full coating', 'amber@crazyseal.com', 'admin'])
  assert.deepEqual(row.not_approved_reason, { note: 'A repair, not a full coating' })
  await runAfter()
  assert.equal(mail().length, 0)
})

test('the photo viewer and Curtis go through one way in: Approve, Doesn’t qualify with a reason, or back to To review', async () => {
  const db = await world()
  const row = await registered(db)
  assert.deepEqual(await actions.setRegistrationStatus(row.id, 'flagged', 'A repair'), { ok: false, error: 'Unknown status' }, 'asking for more is on its page')
  assert.equal((await actions.setRegistrationStatus(row.id, 'not_approved', '')).ok, false)
  assert.equal((await actions.setRegistrationStatus(row.id, 'not_approved', 'Junk')).ok, true)
  assert.equal(row.status, 'not_approved')
  assert.equal((await actions.setRegistrationStatus(row.id, 'submitted')).ok, true)
  assert.equal(row.status, 'submitted')
  assert.equal((await actions.setRegistrationStatus(row.id, 'approved')).ok, true)
  assert.equal(row.status, 'approved')
  await runAfter()
  assert.ok(mail().some((m) => m.to === 'kelly@example.com' && /Approved/.test(m.subject)), 'approving emails the certificate')
  // Sorting photos into Before and After never touches the status.
  assert.equal((await actions.updateRegistrationPhotos(row.id, { before_photo_urls: [PHOTO('b1')] })).ok, true)
  assert.equal(row.status, 'approved')
})

test('the list and the sidebar: To review and Resubmitted wait on us; Next to review goes oldest first; old approved ones sit in Approved', async () => {
  const db = await world()
  const first = await registered(db, { name: 'First In', email: 'first@example.com' })
  const second = await registered(db, { name: 'Second In', email: 'second@example.com' })
  first.created_at = '2026-12-01T00:00:00Z'
  second.created_at = '2026-12-05T00:00:00Z'
  clearAdminCache()
  const data = await getRegistrations({ status: 'submitted', install: 'all', page: 1 })
  assert.deepEqual(data.rows.map((r) => r.name).sort(), ['First In', 'Second In'])
  assert.equal(data.statusCounts.submitted, 2)
  assert.equal(data.statusCounts.approved, 1, 'the old registration')
  assert.equal(data.summary.toReview, 2)
  assert.equal(await countWaitingReviews(), 2)
  assert.equal(await nextToReview(first.id), second.id)
  assert.equal(await nextToReview(second.id), first.id)
  assert.equal(await nextToReview(LEGACY), first.id)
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

test('before migration 060: certificates go out as before, Approve and Doesn’t qualify still work (emailing nobody), and nothing is asked for', async () => {
  const db = await world({ review: false })
  const PRE = '12121212-1212-4212-8212-121212121212'
  db.tables.warranty_registrations.push({ id: PRE, name: 'Pre Review', email: 'pre@example.com', status: 'submitted', created_at: '2026-12-01T00:00:00Z' })
  const pre = db.tables.warranty_registrations.at(-1)
  assert.equal((await certificate(PRE)).kind, 'certificate')
  clearAdminCache()
  const data = await getRegistrations({ status: 'all', install: 'all', page: 1 })
  assert.equal(data.reviewOn, false)
  assert.equal(data.total, 2, 'everything is listed')
  assert.equal(await countWaitingReviews(), 1, 'the one nobody has reviewed')
  assert.match((await actions.requestMoreInfo(PRE, { items: ['after_photos'] })).error, /isn’t switched on yet/)
  assert.equal((await actions.approveRegistration(PRE)).ok, true)
  assert.equal(pre.status, 'approved')
  assert.equal((await actions.markNotApproved(PRE, 'Spam')).ok, true)
  assert.equal(pre.status, 'not_approved')
  assert.equal(db.tables.staff_notes.at(-1).body, 'Doesn’t qualify: Spam')
  await runAfter()
  assert.equal(mail().length, 0)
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

test('before 060, a “flagged” is a 2026-12-13 Doesn’t qualify (060 turns it into not_approved)', async () => {
  const db = await world({ review: false })
  const legacy = db.tables.warranty_registrations.find((r) => r.id === LEGACY)
  legacy.status = 'flagged'
  clearAdminCache()
  const before = await getRegistrations({ status: 'not_approved', install: 'all', page: 1 })
  assert.deepEqual(before.rows.map((r) => r.id), [LEGACY])
  assert.equal(before.statusCounts.flagged, 0)
  // Before 060 every certificate opens, as it always did.
  assert.equal((await certificate(LEGACY)).kind, 'certificate')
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

test('undo is refused while a certificate-link email is still waiting to go', async () => {
  const db = await world()
  const row = await registered(db)
  assert.equal((await actions.approveRegistration(row.id)).ok, true)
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

test('Doesn’t qualify: no email, out of the queue into its own tab, and the customer’s links say to call', async () => {
  const db = await world()
  const row = await registered(db)
  assert.equal((await actions.markNotApproved(row.id, '')).ok, false, 'a reason is required')
  const r = await actions.markNotApproved(row.id, 'A patch on one seam, not a full coating.')
  assert.equal(r.ok, true, r.error)
  assert.equal(row.status, 'not_approved')
  assert.deepEqual(row.not_approved_reason, { note: 'A patch on one seam, not a full coating.' })
  assert.ok(row.not_approved_at)
  assert.equal(row.reviewed_by_name, 'Amber Zep')
  await runAfter()
  // Nobody is emailed: the sales rep tells the customer.
  assert.equal(mail().length, 0)
  assert.deepEqual(db.tables.outbox.map((o) => o.topic).sort(), ['warranty.notification', 'warranty.received'])
  const ev = db.tables.warranty_review_events.find((e) => e.kind === 'not_approved')
  assert.equal(ev.detail.from, 'submitted')
  assert.equal(ev.note, 'A patch on one seam, not a full coating.')
  assert.equal(db.tables.staff_notes.at(-1).body, 'Doesn’t qualify: A patch on one seam, not a full coating.')
  assert.equal((await actions.markNotApproved(row.id, 'A duplicate')).ok, false, 'already marked')

  // Out of the queue and the sidebar count, into its own tab.
  clearAdminCache()
  assert.equal(await countWaitingReviews(), 0)
  const tab = await getRegistrations({ status: 'not_approved', install: 'all', page: 1 })
  assert.deepEqual(tab.rows.map((x) => x.id), [row.id])
  assert.equal(tab.statusCounts.submitted, 0)
  assert.equal(tab.statusCounts.not_approved, 1)
  assert.equal(tab.summary.notQualified, 1)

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

test('Doesn’t qualify can be put back where it was, or approved later', async () => {
  const db = await world()
  const row = await registered(db)
  assert.equal((await actions.reopenRegistration(row.id)).ok, false, 'only one marked Doesn’t qualify')
  // From To review, back to To review.
  assert.equal((await actions.markNotApproved(row.id, 'Junk')).ok, true)
  const back = await actions.reopenRegistration(row.id)
  assert.equal(back.ok, true, back.error)
  assert.equal(row.status, 'submitted')
  assert.equal(db.tables.warranty_review_events.at(-1).kind, 'reopened')
  // From Needs more info, back to Needs more info: the customer's add-photos link works again.
  assert.equal((await actions.requestMoreInfo(row.id, { items: ['after_photos'] })).ok, true)
  await runAfter()
  globalThis.__cs.mail.length = 0
  assert.equal((await actions.markNotApproved(row.id, 'Customer stopped answering.')).ok, true)
  assert.equal((await actions.reopenRegistration(row.id)).ok, true)
  assert.equal(row.status, 'flagged')
  assert.equal((await certificate(row.id)).needsMore, true)
  await runAfter()
  assert.equal(mail().length, 0, 'putting it back emails nobody')
  // Approved straight from Doesn't qualify: the certificate goes out as usual.
  assert.equal((await actions.markNotApproved(row.id, 'Not eligible')).ok, true)
  const ok = await actions.approveRegistration(row.id)
  assert.equal(ok.ok, true, ok.error)
  assert.equal(row.status, 'approved')
  await runAfter()
  assert.deepEqual(mail().map((m) => m.to).sort(), ['chase@roofs.example.com', 'kelly@example.com'])
  assert.equal((await actions.markNotApproved(row.id, 'Junk')).ok, false, 'not once it is approved')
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

test('undoing an approval made from Doesn’t qualify puts it back in Doesn’t qualify', async () => {
  const db = await world()
  const row = await registered(db)
  assert.equal((await actions.markNotApproved(row.id, 'A repair')).ok, true)
  assert.equal((await actions.approveRegistration(row.id)).ok, true)
  globalThis.__cs.after.length = 0 // the certificate email hasn't gone yet
  const undo = await actions.undoApproval(row.id)
  assert.equal(undo.ok, true, undo.error)
  assert.equal(row.status, 'not_approved')
  assert.equal(db.tables.warranty_review_events.at(-1).detail.back_to, 'not_approved')
})

test('Doesn’t qualify takes back a request for more that has not gone yet', async () => {
  const db = await world()
  const row = await registered(db)
  globalThis.__cs.mailFails = 'ECONNRESET'
  assert.equal((await actions.requestMoreInfo(row.id, { items: ['after_photos'] })).ok, true)
  await runAfter()
  globalThis.__cs.mailFails = false
  const asks = db.tables.outbox.filter((o) => o.topic.startsWith('warranty.info_request'))
  assert.equal(asks.length, 2)
  assert.ok(asks.every((o) => o.status === 'pending'), 'waiting for a retry')
  assert.equal((await actions.markNotApproved(row.id, 'A duplicate')).ok, true)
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

test('a View as demo company’s registration emails nobody: no certificate, no request, and its add-photos link takes nothing', async () => {
  const db = await world()
  const DEMO_CO = '56565656-5656-4565-8565-565656565656'
  db.tables.contractors.push({ id: DEMO_CO, name: 'Sample Roofing Co.', import_key: 'demo:amber@crazyseal.com' })
  const row = await registered(db)
  row.contractor_id = DEMO_CO
  assert.match((await actions.requestMoreInfo(row.id, { items: ['after_photos'] })).error, /demo company/)
  assert.match((await actions.approveRegistration(row.id)).error, /demo company/)
  // Even waiting on more, its signed add-photos link sends nothing to Crazy Seal.
  row.status = 'flagged'
  const res = await sendMore({ id: row.id, t: moreInfoToken(row.id), details: 'More photos' })
  assert.equal(res.status, 403)
  assert.equal(row.status, 'flagged')
  await runAfter()
  assert.equal(mail().length, 0)
})

test('approving from Needs more info takes back a request that failed and waits to be tried again; undo says how to send it', async () => {
  const db = await world()
  const row = await registered(db)
  globalThis.__cs.mailFails = 'ECONNRESET'
  assert.equal((await actions.requestMoreInfo(row.id, { items: ['after_photos'] })).ok, true)
  await runAfter()
  globalThis.__cs.mailFails = false
  const asks = db.tables.outbox.filter((o) => o.topic.startsWith('warranty.info_request'))
  assert.equal(asks.length, 2)
  assert.ok(asks.every((o) => o.status === 'pending' && o.attempts > 0), 'tried once, waiting for a retry')
  const approved = await actions.approveRegistration(row.id)
  assert.equal(approved.ok, true, approved.error)
  assert.ok(asks.every((o) => o.status === 'dismissed'), JSON.stringify(asks.map((o) => o.status)))
  globalThis.__cs.after.length = 0 // the certificate email hasn't gone yet
  const undo = await actions.undoApproval(row.id)
  assert.equal(undo.ok, true, undo.error)
  assert.equal(row.status, 'flagged')
  assert.match(undo.message, /Send the same request again/)
  for (const o of db.tables.outbox) o.next_attempt_at = new Date(0).toISOString()
  await deliverDue()
  assert.equal(mail().length, 0, 'neither the old request nor the undone certificate goes')
})

test('the portal by the account’s own email: one from before the review keeps its certificate in To review; the add-photos link only for those who may add it', async () => {
  const db = await world()
  for (const t of ['contractor_members', 'warranty_claims', 'warranty_transfers']) db.tables[t] ??= []
  const { loadPortalWarranties } = await import('@/lib/contractor/warranties')
  const user = { id: '12121212-1212-4121-8121-121212121212', email: 'kelly@example.com' }
  const OLD = '34343434-3434-4343-8343-343434343434'
  db.tables.warranty_registrations.push({ id: OLD, name: 'Kelly Adams', email: 'kelly@example.com', order_number: '#5002', status: 'submitted', review_required: false, created_at: '2025-06-01T00:00:00Z', source: 'web' })
  const asked = await registered(db)
  assert.equal((await actions.requestMoreInfo(asked.id, { items: ['after_photos'] })).ok, true)
  const seen = await loadPortalWarranties(user, null, { orders: [], canAddInfo: true })
  const old = seen.registrations.find((r) => r.id === OLD)
  assert.ok(old?.certificateUrl, 'filed before the review: its certificate still opens while it waits in To review')
  const mine = seen.registrations.find((r) => r.id === asked.id)
  assert.equal(mine.certificateUrl, null, 'under review: no certificate before approval')
  assert.ok(mine.moreInfoUrl, 'one who may add it gets the add-photos link')
  const viewOnly = await loadPortalWarranties(user, null, { orders: [] })
  assert.equal(viewOnly.registrations.find((r) => r.id === asked.id).moreInfoUrl, null, 'left out on the server, not just its button')
  assert.ok(viewOnly.registrations.find((r) => r.id === OLD).certificateUrl)
})

// ─── Changed since you opened it (the owner's decision of 2026-12-14: "they can approve anyway") ───

const { changeSentence, decisionLands, timeAgo } = await import('@/lib/warranty/review-shared')
const minutesAgo = (m) => new Date(Date.now() - m * 60_000).toISOString()
/** Bob, another reviewer, changed it in his own browser: the row and its timeline line. */
function bobDid(db, row, kind, patch, note = null, at = minutesAgo(2)) {
  Object.assign(row, patch)
  db.tables.warranty_review_events.push({ id: `e-${db.tables.warranty_review_events.length}`, registration_id: row.id, kind, actor_type: 'staff', actor_email: 'bob@crazyseal.com', actor_name: 'Bob Reyes', note, detail: {}, created_at: at })
}

test('what a reviewer is told when it changed since they opened it: who, to what, when and why', () => {
  const now = Date.parse('2026-12-14T12:00:00Z')
  const at = (m) => new Date(now - m * 60_000).toISOString()
  assert.equal(changeSentence({ status: 'not_approved', by: 'Bob Reyes', at: at(2), note: 'A repair, not a full coating.' }, now), 'Bob Reyes marked this Doesn’t qualify 2 minutes ago: “A repair, not a full coating”.')
  assert.equal(changeSentence({ status: 'approved', by: 'Bob Reyes', you: true, at: at(0.2), note: null }, now), 'You approved this just now.')
  assert.equal(changeSentence({ status: 'flagged', by: 'Bob Reyes', at: at(90), note: null }, now), 'Bob Reyes asked the customer for more 2 hours ago.')
  assert.equal(changeSentence({ status: 'resubmitted', by: null, customer: true, at: at(60 * 49), note: 'here you go' }, now), 'The customer sent what was asked for 2 days ago.')
  assert.equal(changeSentence({ status: 'submitted', by: null, at: null, note: null }, now), 'Someone else put this back in To review.')
  assert.equal(timeAgo(at(1), now), '1 minute ago')
  assert.equal(timeAgo(null, now), '')
  // Whether going ahead is still possible from there: the actions' own refusals.
  assert.equal(decisionLands('approve', 'not_approved', true), true)
  assert.equal(decisionLands('approve', 'approved', true), false)
  assert.equal(decisionLands('deny', 'approved', true), false, 'under the review an approval stands')
  assert.equal(decisionLands('deny', 'approved', false), true, 'one from before the review can still be turned down')
  assert.equal(decisionLands('ask', 'not_approved', false), false, 'nobody is asked for more on one from before the review')
  assert.equal(decisionLands('reopen', 'approved', true), false)
  assert.equal(decisionLands('back', 'approved', true), true)
})

test('each decision sent with the status the page showed: changed since, nothing happens and it says who; “anyway” goes ahead from what they were told', async () => {
  const db = await world()
  const row = await registered(db)
  // Bob asked for more in his browser while Amber had the page open (To review).
  bobDid(db, row, 'info_requested', { status: 'flagged' }, 'Whole roof, from a ladder')
  const ask = await actions.requestMoreInfo(row.id, { items: ['before_photos'] }, { seen: 'submitted' })
  assert.deepEqual(ask, {
    ok: false,
    error: 'Bob Reyes asked the customer for more 2 minutes ago: “Whole roof, from a ladder”.',
    changed: { status: 'flagged', label: 'Needs more info', by: 'Bob Reyes', you: false, customer: false, at: ask.changed.at, note: 'Whole roof, from a ladder', canGoAhead: true },
  })
  const deny = await actions.markNotApproved(row.id, 'A repair', 'admin', { seen: 'submitted' })
  assert.equal(deny.ok, false)
  assert.equal(deny.changed.canGoAhead, true)
  assert.equal(db.tables.staff_notes.length, 0, 'no staff note for a decision that didn’t happen')
  assert.equal(row.status, 'flagged')
  assert.equal(db.tables.outbox.filter((o) => o.topic === 'warranty.info_request').length, 0, 'and nothing was sent')
  // Doesn't qualify anyway: from the status she was told about.
  assert.equal((await actions.markNotApproved(row.id, 'A repair', 'admin', { seen: 'flagged', anyway: true })).ok, true)
  assert.equal(row.status, 'not_approved')
  assert.equal(db.tables.warranty_review_events.at(-1).detail.anyway, true)
  // Her own decision, from another tab that still shows Needs more info: "You".
  const back = await actions.setRegistrationStatus(row.id, 'submitted', null, 'admin', { seen: 'flagged' })
  assert.equal(back.error, 'You marked this Doesn’t qualify just now: “A repair”.')
  assert.equal(back.changed.you, true)
  // Undo approval when it isn't approved any more: told, and it can't go ahead from there.
  const undo = await actions.undoApproval(row.id, { seen: 'approved' })
  assert.equal(undo.changed.canGoAhead, false)
  assert.equal(row.status, 'not_approved')
  // What it shows now is what it is: Put back goes through.
  assert.equal((await actions.reopenRegistration(row.id, { seen: 'not_approved' })).ok, true)
  assert.equal(row.status, 'flagged')
  // Without the status (an older caller): as it always was.
  assert.equal((await actions.approveRegistration(row.id)).ok, true)
  assert.equal(row.status, 'approved')
})

test('the same status as shown goes straight through; before 060 the change is read from the registration itself', async () => {
  const db = await world({ review: false })
  const row = db.tables.warranty_registrations.find((r) => r.id === LEGACY)
  assert.equal((await actions.setRegistrationStatus(LEGACY, 'not_approved', 'Junk', 'admin', { seen: 'approved' })).ok, true)
  assert.equal(row.status, 'not_approved')
  // Bob approved it again in his browser (before 060 there's no timeline: the row says who and when).
  Object.assign(row, { status: 'approved', reviewed_by_name: 'Bob Reyes', reviewed_by_email: 'bob@crazyseal.com', approved_at: minutesAgo(5) })
  const told = await actions.setRegistrationStatus(LEGACY, 'submitted', null, 'admin', { seen: 'not_approved' })
  assert.equal(told.error, 'Bob Reyes approved this 5 minutes ago.')
  assert.equal(told.changed.canGoAhead, true, 'back to To review can still undo it')
  assert.equal(row.status, 'approved')
  assert.equal((await actions.setRegistrationStatus(LEGACY, 'submitted', null, 'admin', { seen: 'approved', anyway: true })).ok, true)
  assert.equal(row.status, 'submitted')
})
