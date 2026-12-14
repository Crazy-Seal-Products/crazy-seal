// Replays the WarrantyReview model's paths (docs/statecharts/warranty-review) against Crazy Seal's
// real code: the review's server actions (src/lib/portal/admin/warranty-actions.ts) as two staff
// members press them, the customer's add-photos page (/api/warranty/more-info), "email me my
// certificate" (src/lib/warranty/certificate-request.ts) and the outbox that sends it all
// (src/lib/outbox). The database is tests/helpers.mjs's, with 060's warranty_review_step and 039's
// outbox_claim as JavaScript copies; Gmail is the tests' fake mailer.
//
// A race is played by holding one request's query until another request has finished, in the order
// of the model's trace. Each test is named after the model's rule it checks:
//   "holds"  the rule holds on that path (with this folder's patch: NoDecisionOverriddenUnseen's
//            "holds" tests are the "approve anyway" patch, told*.cfg; they fail on f11d2a1c);
//   "fixed"  the rule broke on that path at bc78356d and holds with the patch (the test fails on
//            bc78356d's code);
//   "breaks" the rule still breaks on that path: the test asserts what the code does, so it fails
//            once that is fixed. Turn it round then.
// Run with: node --import ./warranty-review.register.mjs --test warranty-review.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'

process.env.PDF_SECRET = 'replay-warranty-secret'
process.env.NEXT_PUBLIC_SITE_URL = 'https://crazyseal.com'
delete process.env.PORTAL_ADMIN_USERS

const { setup, post, runAfter, mail } = await import('../../../../tests/helpers.mjs')
const { asStaff } = await import('./warranty-review.fakes.mjs')
const actions = await import('@/lib/portal/admin/warranty-actions')
const { POST: moreInfo } = await import('@/app/api/warranty/more-info/route')
const { deliverDue } = await import('@/lib/outbox')
const { sendCertificateLinks } = await import('@/lib/warranty/certificate-request')
const { certificateView } = await import('@/lib/warranty/certificate-view')
const { certificateToken, moreInfoToken } = await import('@/lib/warranty/certificate')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')

const REG = 'b0000000-0000-4000-8000-000000000001'
const P = (n) => `https://media.crazyseal.com/user-uploads/warranty/${n}.jpg`
const CERTIFICATE = 'Your Crazy Seal 50-Year Warranty Is Approved'
const OLD_CERTIFICATE = 'Your Crazy Seal 50-Year Warranty Is Registered'
const REQUEST = 'We Need a Little More for Your Crazy Seal Warranty'

// Ann is an Admin, Bob a Sales rep (Warranties is one of a rep's sections, with every button, since
// 2026-12-10); both signed in to the Crazy Seal Admin with their staff accounts.
const STAFF = [
  { id: 'a0000000-0000-4000-8000-00000000000a', auth_user_id: 'auth-ann', name: 'Ann Reyes', email: 'ann@crazyseal.com', role: 'admin', is_active: true },
  { id: 'a0000000-0000-4000-8000-00000000000b', auth_user_id: 'auth-bob', name: 'Bob Tran', email: 'bob@crazyseal.com', role: 'sales_rep', is_active: true },
]
const ann = (fn) => asStaff({ staffUserId: 'auth-ann' }, fn)
const bob = (fn) => asStaff({ staffUserId: 'auth-bob' }, fn)

/**
 * One registration, Kelly's: filed under the review (To review), or (old) before it began and
 * approved then, its certificate emailed when it came in.
 */
function world({ old = false } = {}) {
  resetLocalRateLimits()
  clearAdminCache()
  const row = {
    id: REG, name: 'Kelly Adams', email: 'kelly@example.com', phone: null, order_number: '9001', customer_details: null, install_type: 'diy',
    installer_name: null, installer_phone: null, installer_email: null, rating: null, experience_notes: null, contractor_notes: null,
    before_photo_urls: [P('b1')], after_photo_urls: [P('a1')], photo_urls: [P('b1'), P('a1')],
    status: old ? 'approved' : 'submitted', review_required: !old, source: 'web', contractor_id: null,
    created_at: old ? '2025-03-01T00:00:00Z' : '2026-12-14T08:00:00Z',
  }
  const db = setup({
    tables: {
      warranty_registrations: [row], warranty_review_events: [], staff_notes: [], contractors: [], outbox: [],
      staff: structuredClone(STAFF), admin_role_permissions: [], admin_access_log: [], shopify_orders: [], shopify_customers: [],
    },
    unique: { outbox: [['dedupe_key']] },
  })
  return { db, row }
}

/** Holds the first query that matches until released: `reached` resolves when it arrives. */
function pauseAt(db, match) {
  let arrived, release
  const reached = new Promise((r) => (arrived = r))
  const gate = new Promise((r) => (release = r))
  let armed = true
  db.hooks.before.push(async (q) => {
    if (armed && match(q)) {
      armed = false
      arrived()
      await gate
    }
  })
  return { reached, release }
}

/** Holds each of the first n matching queries until all n have arrived. */
function meetAt(db, n, match) {
  let open
  let count = 0
  const all = new Promise((r) => (open = r))
  db.hooks.before.push(async (q) => {
    if (count < n && match(q)) {
      if (++count === n) open()
      await all
    }
  })
}

const step = (pick = () => true) => ({ table, query }) => table === 'rpc:warranty_review_step' && pick(query.args)
/** The server stopped before a request's after() work ran: what it queued waits for the cron. */
const cutOff = () => void (globalThis.__cs.after.length = 0)
/** A minute later: every email waiting for a retry is due. */
const later = (db) => db.tables.outbox.forEach((o) => (o.next_attempt_at = new Date(0).toISOString()))
const toKelly = () => mail().filter((m) => m.to === 'kelly@example.com').map((m) => m.subject)
const customerSees = async () => (await certificateView(REG, certificateToken(REG), async () => false)).kind
const sendMore = (body) => post(moreInfo, '/api/warranty/more-info/', { id: REG, t: moreInfoToken(REG), ...body }, { ip: `198.51.100.${Math.floor(Math.random() * 200) + 1}` })

// ─── Certificates ───

test('holds OneCertificatePerApproval: Ann and Bob press Approve at the same moment, and one certificate goes out', async () => {
  const { db, row } = world()
  meetAt(db, 2, step())
  const [a, b] = await Promise.all([ann(() => actions.approveRegistration(REG)), bob(() => actions.approveRegistration(REG))])
  assert.deepEqual([a.ok, b.ok].sort(), [false, true])
  assert.match((a.ok ? b : a).error, /Someone else just changed this registration/)
  assert.equal(row.status, 'approved')
  await runAfter()
  assert.deepEqual(toKelly(), [CERTIFICATE])
})

test('holds: Ann approves while Bob’s Doesn’t qualify is on its way; Bob is told someone else changed it, and his note is taken back', async () => {
  const { db, row } = world()
  const held = pauseAt(db, step((a) => a.p_patch?.status === 'not_approved'))
  const deny = bob(() => actions.markNotApproved(REG, 'Looks like a repair'))
  await held.reached
  assert.equal(db.tables.staff_notes.length, 1, 'the reason is saved first')
  assert.equal((await ann(() => actions.approveRegistration(REG))).ok, true)
  held.release()
  const denied = await deny
  assert.equal(denied.ok, false)
  assert.match(denied.error, /Someone else just changed/)
  assert.equal(db.tables.staff_notes.length, 0, 'the note goes when the status can’t change')
  assert.equal(row.status, 'approved')
})

test('holds NoDecisionOverriddenUnseen: Bob marks it Doesn’t qualify while Ann has it open in the photo viewer; her Approve is refused and says so, and “Approve anyway” goes through', async () => {
  // TLC's shortest path at f11d2a1c (today.cfg, 4 steps): Ann looks at it (To review), Bob's Doesn't
  // qualify lands, Ann's approval lands from Doesn't qualify (REVIEWABLE includes it, for a reviewer
  // changing their mind) and emails the certificate. With the decision sending the status the viewer
  // showed (told.cfg), the approval is refused and Ann is told who changed it, to what and why; she
  // may still approve, after being told (the owner's decision of 2026-12-14).
  const { db, row } = world()
  // Ann opened the photo viewer on the To review queue: Kelly's shows To review.
  const shown = row.status
  assert.equal(shown, 'submitted')
  assert.equal((await bob(() => actions.markNotApproved(REG, 'Looks like a repair'))).ok, true)
  assert.equal(row.status, 'not_approved')
  // Ann reaches Kelly's in the viewer and presses A twice (setRegistrationStatus, as the viewer does).
  const told = await ann(() => actions.setRegistrationStatus(REG, 'approved', null, 'admin', { seen: shown }))
  assert.equal(told.ok, false)
  assert.equal(told.error, 'Bob Tran marked this Doesn’t qualify just now: “Looks like a repair”.')
  assert.equal(told.changed.status, 'not_approved')
  assert.equal(told.changed.label, 'Doesn’t qualify')
  assert.equal(told.changed.by, 'Bob Tran')
  assert.equal(told.changed.canGoAhead, true)
  assert.equal(row.status, 'not_approved', 'Bob’s decision stands')
  await runAfter()
  assert.deepEqual(toKelly(), [], 'and nothing was emailed')
  // Ann reads it and presses Approve anyway: from the status she was told about.
  const anyway = await ann(() => actions.setRegistrationStatus(REG, 'approved', null, 'admin', { seen: told.changed.status, anyway: true }))
  assert.equal(anyway.ok, true, anyway.error)
  assert.equal(row.status, 'approved')
  await runAfter()
  assert.deepEqual(toKelly(), [CERTIFICATE])
  const line = db.tables.warranty_review_events.findLast((e) => e.kind === 'approved')
  assert.equal(line.detail.anyway, true, 'the timeline says she went ahead anyway')
  assert.equal(line.detail.from, 'not_approved')
})

test('holds NoDecisionOverriddenUnseen: Bob’s Doesn’t qualify lands between Ann’s read and her approval’s step; the step is from what she saw, so she’s told', async () => {
  // The read sees To review (as Ann's page did); Bob's decision lands while her approval waits for its
  // step; warranty_review_step is from To review only, so it's refused, and the answer says who.
  const { db, row } = world()
  const held = pauseAt(db, step((a) => a.p_patch?.status === 'approved'))
  const approving = ann(() => actions.approveRegistration(REG, { seen: 'submitted' }))
  await held.reached
  assert.equal((await bob(() => actions.markNotApproved(REG, 'Duplicate of an older one'))).ok, true)
  held.release()
  const told = await approving
  assert.equal(told.ok, false)
  assert.match(told.error, /^Bob Tran marked this Doesn’t qualify just now: “Duplicate of an older one”\.$/)
  assert.equal(row.status, 'not_approved')
  assert.equal(db.tables.outbox.filter((o) => o.topic === 'warranty.approved').length, 0, 'no certificate queued')
})

test('holds NoDecisionOverriddenUnseen: a change made after Ann was told is told again, not overridden', async () => {
  // Ann (seen To review) is told Bob asked for more; before she presses Ask anyway, Bob marks it
  // Doesn't qualify. Her "anyway" carries the status she was told (Needs more info), so it's refused.
  const { row } = world()
  assert.equal((await bob(() => actions.requestMoreInfo(REG, { items: ['before_photos'], note: 'Whole roof, please' }))).ok, true)
  const told = await ann(() => actions.approveRegistration(REG, { seen: 'submitted' }))
  assert.equal(told.error, 'Bob Tran asked the customer for more just now: “Whole roof, please”.')
  assert.equal((await bob(() => actions.markNotApproved(REG, 'A repair'))).ok, true)
  const again = await ann(() => actions.approveRegistration(REG, { seen: told.changed.status, anyway: true }))
  assert.equal(again.ok, false)
  assert.equal(again.error, 'Bob Tran marked this Doesn’t qualify just now: “A repair”.')
  assert.equal(row.status, 'not_approved')
})

test('holds NoDecisionOverriddenUnseen: one from before the review: Bob’s Doesn’t qualify doesn’t land over Ann’s approval he never saw', async () => {
  // TLC (today-old.cfg, 4 steps): Bob looks (To review), Ann approves (the status only), Bob's
  // Doesn't qualify lands from Approved (allowed for one from before the review).
  const { db, row } = world({ old: true })
  row.status = 'submitted'
  assert.equal((await ann(() => actions.approveRegistration(REG, { seen: 'submitted' }))).ok, true)
  const told = await bob(() => actions.setRegistrationStatus(REG, 'not_approved', 'Not our product', 'admin', { seen: 'submitted' }))
  assert.equal(told.ok, false)
  assert.equal(told.error, 'Ann Reyes approved this just now.')
  assert.equal(told.changed.canGoAhead, true, 'one from before the review can still be marked Doesn’t qualify')
  assert.equal(row.status, 'approved')
  assert.equal(db.tables.staff_notes.length, 0, 'no staff note for a decision that didn’t happen')
  assert.equal((await bob(() => actions.setRegistrationStatus(REG, 'not_approved', 'Not our product', 'admin', { seen: 'approved', anyway: true }))).ok, true)
  assert.equal(row.status, 'not_approved')
})

test('fixed NoCertificateLeftForDoesntQualify: an old registration’s resent certificate that failed is taken back when it’s marked Doesn’t qualify', async () => {
  // TLC (today-old.cfg; its shortest path, 4 steps, leaves the resend waiting without a failure):
  // Ann resends the certificate, Gmail fails (it waits a minute for a retry), Bob marks it Doesn't
  // qualify, the retry sends it. At bc78356d markNotApproved took back only requests for more, and
  // only under the review.
  const { db, row } = world({ old: true })
  globalThis.__cs.mailFails = 'ECONNRESET'
  assert.equal((await ann(() => actions.resendCertificate(REG))).ok, true)
  await runAfter()
  globalThis.__cs.mailFails = false
  const resent = db.tables.outbox.filter((o) => o.topic === 'warranty.confirmation')
  assert.equal(resent.length, 1)
  assert.equal(resent[0].status, 'pending', 'waiting for its retry')
  assert.equal((await bob(() => actions.markNotApproved(REG, 'Not our product on that roof'))).ok, true)
  assert.equal(row.status, 'not_approved')
  later(db)
  await deliverDue()
  assert.deepEqual(toKelly(), [], 'no certificate for one that doesn’t qualify')
  assert.equal(resent[0].status, 'dismissed')
  assert.equal(await customerSees(), 'pending', 'and its link says to call')
})

test('breaks CertificateOnlyWhenItOpens: Ann undoes her approval while Bob resends the certificate; the resent email goes out for a registration back in To review', async () => {
  // TLC's shortest path (today.cfg, 7 steps): Ann approves; Ann presses Undo and its checks pass
  // (nothing sent, no resend); Bob resends (from Approved: it lands); Ann's undo lands (from
  // Approved, taking back only the approval's own email); the outbox sends Bob's resend.
  const { db, row } = world()
  assert.equal((await ann(() => actions.approveRegistration(REG))).ok, true)
  cutOff()
  const held = pauseAt(db, step((a) => Array.isArray(a.p_cancel)))
  const undo = ann(() => actions.undoApproval(REG))
  await held.reached
  assert.equal((await bob(() => actions.resendCertificate(REG))).ok, true)
  held.release()
  assert.equal((await undo).ok, true)
  assert.equal(row.status, 'submitted')
  await runAfter()
  assert.deepEqual(toKelly(), [CERTIFICATE], 'today: the certificate reaches Kelly')
  assert.equal(await customerSees(), 'pending', '…and its link says it’s being reviewed')
})

test('breaks CertificateOnlyWhenItOpens: Kelly’s “email me my certificate” lands between Ann’s Undo checks and the undo itself', async () => {
  // TLC's shortest path in fixed.cfg (7 steps): the request reads that the certificate opens between
  // Ann's Undo checks and the undo, and queues its email outside the registration's lock (in that
  // trace after the undo; here before it, and sent). Its own send then also delivers other emails
  // that are due, so the undo has to land before that second delivery (here: while it waits for its
  // claim), or the approval's email goes first and the undo is refused.
  const { db, row } = world()
  assert.equal((await ann(() => actions.approveRegistration(REG))).ok, true)
  cutOff()
  const held = pauseAt(db, step((a) => Array.isArray(a.p_cancel)))
  const undo = ann(() => actions.undoApproval(REG))
  await held.reached
  const rest = pauseAt(db, ({ table, query }) => table === 'rpc:outbox_claim' && query.args.p_ids == null)
  const asked = sendCertificateLinks({ email: 'kelly@example.com' })
  await rest.reached
  held.release()
  assert.equal((await undo).ok, true, 'today: the undo still lands')
  rest.release()
  assert.equal(await asked, 1)
  assert.equal(row.status, 'submitted')
  assert.deepEqual(mail().map((m) => m.subject), ['Your Crazy Seal warranty certificate'])
  assert.equal(await customerSees(), 'pending')
})

test('breaks UndoOnlyBeforeAnyoneHasIt: the certificate email is tried (and times out) between Ann’s Undo checks and the undo, which still takes it back', async () => {
  // TLC's shortest path (today.cfg, 6 steps): undoBlocker refuses a waiting email that was tried once
  // (a timed-out send may still have arrived), but warranty_review_step only checks the email's
  // status (pending), not its tries, so a try that fails in between doesn't stop the undo.
  const { db, row } = world()
  assert.equal((await ann(() => actions.approveRegistration(REG))).ok, true)
  cutOff()
  const held = pauseAt(db, step((a) => Array.isArray(a.p_cancel)))
  const undo = ann(() => actions.undoApproval(REG))
  await held.reached
  globalThis.__cs.mailFails = 'ETIMEDOUT'
  await deliverDue()
  globalThis.__cs.mailFails = false
  const sent = db.tables.outbox.find((o) => o.topic === 'warranty.approved')
  assert.equal(sent.status, 'pending')
  assert.equal(sent.attempts, 1, 'tried once: it may have reached Kelly')
  held.release()
  assert.equal((await undo).ok, true, 'today: undone anyway')
  assert.equal(row.status, 'submitted')
  assert.equal(sent.status, 'dismissed')
})

// ─── Requests for more ───

test('fixed NoRequestLeftAfterDecision: Bob asks for more, his request’s email hasn’t gone yet, Ann approves: no “we need a little more” follows the certificate', async () => {
  // TLC's shortest path (today.cfg, 5 steps): Ann looks (To review), Bob asks for more, Ann's
  // approval lands from Needs more info and takes back only request emails that already failed.
  // Here Bob's request's own send was cut off (the server stopped before after() ran), so it waits
  // for the cron; Ann's approval delivers its certificate and then the waiting request.
  const { db, row } = world()
  assert.equal((await bob(() => actions.requestMoreInfo(REG, { items: ['before_photos'] }))).ok, true)
  cutOff()
  assert.equal((await ann(() => actions.approveRegistration(REG))).ok, true)
  assert.equal(row.status, 'approved')
  await runAfter()
  later(db)
  await deliverDue()
  assert.deepEqual(toKelly(), [CERTIFICATE], 'only the certificate')
  assert.ok(db.tables.outbox.filter((o) => o.topic === 'warranty.info_request').every((o) => o.status === 'dismissed'))
})

test('breaks NoRequestSentAfterDecision: a request email being sent when Ann approves fails, and its retry asks Kelly for more after her approval', async () => {
  // TLC (today.cfg and fixed.cfg): an approval takes back only what's waiting (pending or dead),
  // after its own step, and one being sent right now is left to go. The shortest path (5 steps) is
  // the outbox claiming Bob's request between Ann's approval and her take-back; this one is longer
  // but wider: the send being made when she approves fails, and it is retried later, after the
  // approval. Nothing checks the registration again before sending.
  const { db, row } = world()
  assert.equal((await bob(() => actions.requestMoreInfo(REG, { items: ['after_photos'] }))).ok, true)
  // Gmail hangs on the request, then times out (and its own second try in sendEmail fails too).
  let fail
  let tries = 0
  globalThis.__cs.mailFails = (m) => (m.subject !== REQUEST ? false : ++tries === 1 ? new Promise((r) => (fail = r)) : 'ETIMEDOUT')
  const sending = runAfter()
  while (!fail) await new Promise((r) => setImmediate(r))
  assert.equal(db.tables.outbox.find((o) => o.topic === 'warranty.info_request').status, 'sending')
  assert.equal((await ann(() => actions.approveRegistration(REG))).ok, true)
  fail('ETIMEDOUT')
  await sending
  globalThis.__cs.mailFails = false
  assert.equal(row.status, 'approved')
  await runAfter()
  later(db)
  await deliverDue()
  assert.deepEqual(toKelly(), [CERTIFICATE, REQUEST], 'today: “we need a little more” after “approved”')
})

// ─── The customer's additions ───

test('holds AdditionsOnlyWhileWaiting: Kelly’s photos on their way when Ann approves are refused, and the approval stands', async () => {
  const { db, row } = world()
  assert.equal((await ann(() => actions.requestMoreInfo(REG, { items: ['before_photos'] }))).ok, true)
  const held = pauseAt(db, step((a) => a.p_patch?.status === 'resubmitted'))
  const sent = sendMore({ before_photo_urls: [P('b2')] })
  await held.reached
  assert.equal((await ann(() => actions.approveRegistration(REG))).ok, true)
  held.release()
  assert.equal((await sent).status, 409)
  assert.equal(row.status, 'approved')
  assert.deepEqual(row.before_photo_urls, [P('b1')])
})

test('holds OneAnswerPerRequest: Kelly and her installer answer the same request at once; one lands, the other is told it isn’t waiting', async () => {
  const { db, row } = world()
  assert.equal((await ann(() => actions.requestMoreInfo(REG, { items: ['before_photos', 'after_photos'] }))).ok, true)
  meetAt(db, 2, step((a) => a.p_patch?.status === 'resubmitted'))
  const [one, two] = await Promise.all([sendMore({ before_photo_urls: [P('b2')] }), sendMore({ after_photo_urls: [P('a2')] })])
  assert.deepEqual([one.status, two.status].sort(), [200, 409])
  assert.equal(row.status, 'resubmitted')
  assert.equal(db.tables.warranty_review_events.filter((e) => e.kind === 'resubmitted').length, 1)
})

test('breaks AddedPhotosStay: the installer’s photos go missing when Kelly’s older submission lands after Ann asks again', async () => {
  // TLC's shortest path (today-photos.cfg, 8 steps): Ann asks; Kelly's and the installer's pages
  // both read the registration; the installer's lands (Resubmitted); Ann asks again (Needs more
  // info); Kelly's lands, writing the photo lists it read before the installer's were added.
  const { db, row } = world()
  assert.equal((await ann(() => actions.requestMoreInfo(REG, { items: ['before_photos', 'after_photos'] }))).ok, true)
  const held = pauseAt(db, step((a) => a.p_patch?.before_photo_urls?.includes(P('kelly'))))
  const kelly = sendMore({ before_photo_urls: [P('kelly')] })
  await held.reached
  assert.equal((await sendMore({ before_photo_urls: [P('installer')] })).status, 200)
  assert.ok(row.photo_urls.includes(P('installer')))
  assert.equal((await ann(() => actions.requestMoreInfo(REG, { items: ['before_photos'] }))).ok, true)
  held.release()
  assert.equal((await kelly).status, 200)
  assert.ok(row.photo_urls.includes(P('kelly')))
  assert.deepEqual(row.before_photo_urls, [P('b1'), P('kelly')], 'today: the installer’s before photo is gone')
  assert.ok(!row.photo_urls.includes(P('installer')), 'and from every photo list the page and the certificate show')
  assert.ok(db.tables.warranty_review_events.some((e) => e.kind === 'resubmitted' && e.detail.added.before.includes(P('installer'))), 'only the timeline still names it')
})

// ─── Who can review ───

test('holds: a Sales rep reviews warranties as before (the Warranties section, every button); with Warranties turned off for reps, every review action is refused', async () => {
  const { db, row } = world()
  assert.equal((await bob(() => actions.requestMoreInfo(REG, { items: ['before_photos'] }))).ok, true)
  assert.equal((await bob(() => actions.approveRegistration(REG))).ok, true)
  assert.equal(row.status, 'approved')
  db.tables.admin_role_permissions.push({ role: 'sales_rep', section: 'warranties', allowed: false })
  for (const press of [
    () => actions.undoApproval(REG),
    () => actions.resendCertificate(REG),
    () => actions.approveRegistration(REG),
    () => actions.markNotApproved(REG, 'A repair'),
    () => actions.requestMoreInfo(REG, { items: ['before_photos'] }),
    () => actions.reopenRegistration(REG),
    () => actions.resendInfoRequest(REG),
    () => actions.setRegistrationStatus(REG, 'submitted'),
  ]) {
    await assert.rejects(bob(press), (e) => /no-access\/\?section=warranties/.test(e.redirectTo ?? ''))
  }
  assert.equal(row.status, 'approved')
})
