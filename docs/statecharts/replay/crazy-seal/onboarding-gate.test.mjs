// Replays the OnboardingGate model's paths (docs/statecharts/onboarding-gate) on Crazy Seal's real
// code: the getting-started steps and Finish (src/lib/onboarding/actions.ts), staff marking a
// contractor Qualified or taking it away (src/lib/portal/admin/onboarding-actions.ts), the welcome
// page's saves (startIntroVideo, finishIntroVideo) and its redirect check (needsWelcome), and View
// as. A fake database, fake browsers that each keep their own cookies (asBrowser), and a fake staff
// sign-in, from contractor-team.fakes.mjs. No email, Shopify or charge is involved anywhere here.
//
// A race is played by holding one request's query until another request has run, in the order of
// the model's trace. Tests named "holds" assert a rule. Tests named "breaks" assert what the code
// does today (bc78356d), so they fail once that is fixed: turn them round then. The two about
// Qualified coming back were checked with the fix the model calls Fixed (qualifyIfDone reads
// Qualified first, then the steps, and filters its write on the row as read): turned round, they
// pass with it. That fix is not in the code: Get started is being restructured.
// Run with: node --import ./contractor-team.register.mjs --test onboarding-gate.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'

process.env.SUPABASE_SECRET_KEY = 'replay-only-secret'

const { asBrowser, currentBrowser, createTeamDb } = await import('./contractor-team.fakes.mjs')
const actions = await import('@/lib/onboarding/actions')
const { setContractorQualified } = await import('@/lib/portal/admin/onboarding-actions')
const { needsWelcome } = await import('@/lib/onboarding/intro')
const { getViewerState } = await import('@/lib/contractor/viewer')
const { startViewAs } = await import('@/lib/pro/view-as')
const { createSession } = await import('@/lib/pro/auth')
const { SESSION_COOKIE } = await import('@/lib/pro/config')

const M = 'c0000000-0000-4000-8000-000000000001'
const ANN = 'a0000000-0000-4000-8000-000000000001'
const BOB = 'a0000000-0000-4000-8000-000000000002'
const STAFF = { email: 'amber@crazyseal.com', name: 'Amber Ortiz', role: 'admin', via: 'staff' }
const V1 = { url: 'https://media.crazyseal.com/site-assets/training/intro-video/welcome.mp4', title: 'Welcome', duration: 100 }
const V2 = { ...V1, url: 'https://media.crazyseal.com/site-assets/training/intro-video/welcome-2.mp4' }
const ago = (seconds) => new Date(Date.now() - seconds * 1000).toISOString()
/** The practice kit's record as savePracticeKit keeps it (shortened: no lines). */
const PRACTICE_KIT = { inputs: { application: 'rv', installMethod: 'over-existing', rvLengthFt: 30, seamsFt: 20, color: 'White' }, shipTo: null, summary: '30 ft RV roof', lines: [], total: 512.4 }
const PRACTICE_ORDER = { number: 'PRACTICE-1001', total: 512.4, summary: '30 ft RV roof' }
const WARRANTY = { order_number: 'PRACTICE-1001', name: 'Pat Owner', email: 'pat@example.com', project_type: 'RV Roof', before_photos: 2, after_photos: 1, rating: 5, warranty_consent: true }

const account = (id, email, name) => ({
  id, email, display_name: name, business_name: null, phone: null, shopify_customer_id: null, status_override: null,
  password_hash: 'set', password_set_at: '2026-11-01T00:00:00Z', last_login_at: '2026-11-20T00:00:00Z', last_magic_link_at: null, invited_at: null, created_at: '2026-11-01T00:00:00Z',
})
const seat = (id, role) => ({ pro_user_id: id, contractor_id: M, role, status: 'active', title: null, invited_by: null, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', accepted_at: '2026-11-01T00:00:00Z', access: null })
const step = (name, data = {}) => ({ contractor_id: M, step: name, completed_at: '2026-12-10T00:00:00Z', completed_by: ANN, completed_by_name: 'Ann Marsh', data })
/** Every step but the video (no video yet: four steps), with the practice order's record. */
const ALL_STEPS = () => [step('page'), step('quote', PRACTICE_KIT), step('order', PRACTICE_ORDER), step('warranty', { orderNumber: 'PRACTICE-1001', before: 2, after: 1, rating: 5 })]

/** Contractor M: Ann (owner) and Bob (admin); `onboarding` and `steps` as given; the welcome video `video` or none. */
function world({ onboarding = [], steps = [], video = null, views = [] } = {}) {
  const db = createTeamDb({
    pro_users: [account(ANN, 'ann@marshrv.com', 'Ann Marsh'), account(BOB, 'bob@marshrv.com', 'Bob Lee')],
    contractors: [{ id: M, slug: 'marsh-rv', segment: 'rv', company: 'Marsh RV Roofing', first_name: null, last_name: null, email: 'office@marshrv.com', phone: null, is_listed: true, import_key: null, theme: 'seal', shopify_customer_ids: [], unlinked_customer_ids: [], source: 'admin', created_at: '2026-11-01T00:00:00Z', pricing_tier_id: null, rep_id: null, payment_terms: 'card' }],
    contractor_members: [seat(ANN, 'owner'), seat(BOB, 'admin')],
    contractor_onboarding: onboarding,
    contractor_onboarding_steps: steps,
    contractor_intro_views: views,
    contractor_activity: [],
    accelerator_program: [{ id: 1, name: 'Business Accelerator Program', intro_video: video }],
    pricing_settings: [{ id: true, offer_hours: 72, offer_discount_pct: 10, qualified_discounts: [], account_terms_admin_only: false }],
    pricing_log: [],
    pro_sessions: [],
    quotes: [],
    warranty_registrations: [],
    outbox: [],
    admin_view_as_log: [],
  })
  globalThis.__ct = { db, jar: new Map(), admin: STAFF, mail: [] }
  return db
}

const browserOf = async (id) => new Map([[SESSION_COOKIE, await createSession(id, { via: 'link' })]])
const qualified = (db) => db.tables.contractor_onboarding.find((r) => r.contractor_id === M) ?? null
const stepsOf = (db) => db.tables.contractor_onboarding_steps.filter((s) => s.contractor_id === M).map((s) => s.step).sort()

/** Holds the first query that matches (before it runs) until released. */
function holdAt(db, match) {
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

/** Lets whatever is already in flight (a read sent at the same time as a held one) land. */
const settle = () => new Promise((r) => setTimeout(r, 20))

test('QualifiedOnlyByStepsOrStaff breaks: Qualified taken away while a member redoes a step comes back, with no step done', async () => {
  // The model's shortest trace (today-takeaway.cfg, 8 steps). The company finished getting started.
  // Ann taps Done on her customer page again (a step she already did): no write, then qualifyIfDone.
  // On bc78356d its read of Qualified and its read of the steps go out at once: the steps are read
  // before staff's take-away deletes them, Qualified after the take-away cleared it, so Ann's request
  // makes the company Qualified again, with no step done. With the model's fix, Qualified is read
  // first and the steps after it, and the write is filtered on the row as it was read.
  const db = world({ onboarding: [{ contractor_id: M, qualified_at: '2026-12-10T00:00:00Z', qualified_by: 'onboarding', note: null, discounts_kept_at: null, discounts_kept_by: null, updated_at: '2026-12-10T00:00:00Z', updated_by: 'Ann Marsh' }], steps: ALL_STEPS() })
  const ann = await browserOf(ANN)
  let reads = 0
  // Ann's second read of contractor_onboarding: the first is begin()'s, the second qualifyIfDone's.
  const held = holdAt(db, ({ table, op }) => table === 'contractor_onboarding' && op === 'select' && currentBrowser() === ann && ++reads === 2)
  const redo = asBrowser(ann, () => actions.confirmOnboardingStep('page'))
  await held.reached
  await settle()
  assert.deepEqual(await setContractorQualified(M, false), { ok: true, message: 'Qualified taken away' })
  assert.deepEqual(stepsOf(db), [], 'the take-away cleared the steps')
  held.release()
  const r = await redo
  assert.equal(r.ok, true)
  assert.equal(r.qualified, true, 'today: Ann’s request qualifies the company again (the rule: it doesn’t)')
  assert.equal(qualified(db).qualified_by, 'onboarding', 'today: Qualified is back (the rule: it stays taken away)')
  assert.deepEqual(stepsOf(db), [], 'with no step done')
})

test('QualifiedOnlyByStepsOrStaff breaks: staff mark Qualified and take it away while a member’s Finish is on its way, and Finish makes it Qualified', async () => {
  // today.cfg's shortest trace (16 steps), the window that reading Qualified first doesn't close.
  // Every step is done but Qualified didn't save, so Ann taps Finish (finishOnboarding). Her request
  // has read "not Qualified" and every step; before its write lands, staff mark the company Qualified
  // and then take it away (which deletes the steps). On bc78356d Ann's write, filtered only on "not
  // Qualified", then lands: Qualified with no step done. With the model's fix it is also filtered on
  // the row as she read it (no row then, so nobody's name on it), and staff's writes put Amber's on it.
  const db = world({ steps: ALL_STEPS() })
  const ann = await browserOf(ANN)
  const held = holdAt(db, ({ table, op, query }) => table === 'contractor_onboarding' && op === 'update' && 'qualified_at' in (query.payload ?? {}) && currentBrowser() === ann)
  const finish = asBrowser(ann, () => actions.finishOnboarding())
  await held.reached
  assert.deepEqual(await setContractorQualified(M, true), { ok: true, message: 'Marked Qualified' })
  assert.deepEqual(await setContractorQualified(M, false), { ok: true, message: 'Qualified taken away' })
  held.release()
  assert.equal((await finish).qualified, true, 'today: Finish says “You’re Qualified!” (the rule: it didn’t save)')
  assert.equal(qualified(db).qualified_by, 'onboarding', 'today: Qualified is back (the rule: it stays taken away)')
  assert.deepEqual(stepsOf(db), [], 'with no step done')
})

test('QualifiedOnce holds: two members finishing the last step at the same moment make the company Qualified once', async () => {
  // today-members.cfg. Ann and Bob both register the practice warranty: both begin() before either
  // writes, so both see the step as not done yet; the qualify update is filtered on "not Qualified".
  const db = world({ steps: ALL_STEPS().filter((s) => s.step !== 'warranty') })
  const [ann, bob] = [await browserOf(ANN), await browserOf(BOB)]
  meetAt(db, 2, ({ table, op }) => table === 'contractor_onboarding_steps' && op === 'upsert')
  meetAt(db, 2, ({ table, op, query }) => table === 'contractor_onboarding' && op === 'update' && 'qualified_at' in (query.payload ?? {}))
  const [a, b] = await Promise.all([asBrowser(ann, () => actions.registerPracticeWarranty(WARRANTY)), asBrowser(bob, () => actions.registerPracticeWarranty(WARRANTY))])
  assert.ok(a.ok && b.ok)
  assert.equal([a, b].filter((x) => x.qualified).length, 1, 'one of them is told “You’re Qualified!”')
  assert.equal(qualified(db).qualified_by, 'onboarding')
  assert.equal(db.tables.contractor_activity.filter((x) => x.entity_id === 'qualified').length, 1, 'Qualified is logged once')
  assert.equal(db.tables.contractor_onboarding_steps.filter((s) => s.step === 'warranty').length, 1)
  // Each of them is logged as finishing the step, though one write was a no-op (a nit).
  assert.equal(db.tables.contractor_activity.filter((x) => x.entity_id === 'warranty').length, 2)
})

test('StepsInOrder breaks: a step being saved while staff take Qualified away is kept, with nothing before it', async () => {
  // today.cfg's shortest trace (8 steps). Staff marked the company Qualified by hand while it was
  // halfway through (page and practice kit done). Bob places the practice order: begin() sees the
  // steps before it done; then staff take Qualified away, which deletes the steps; then Bob's write
  // lands. The company starts again with the order done and nothing before it: redoing the steps,
  // they skip the practice order.
  const db = world({ onboarding: [{ contractor_id: M, qualified_at: '2026-12-11T00:00:00Z', qualified_by: 'amber@crazyseal.com', note: null, discounts_kept_at: null, discounts_kept_by: null, updated_at: '2026-12-11T00:00:00Z', updated_by: 'Amber Ortiz' }], steps: ALL_STEPS().filter((s) => ['page', 'quote'].includes(s.step)) })
  const bob = await browserOf(BOB)
  const held = holdAt(db, ({ table, op }) => table === 'contractor_onboarding_steps' && op === 'upsert' && currentBrowser() === bob)
  const order = asBrowser(bob, () => actions.placePracticeOrder())
  await held.reached
  assert.deepEqual(await setContractorQualified(M, false), { ok: true, message: 'Qualified taken away' })
  held.release()
  assert.equal((await order).ok, true)
  assert.deepEqual(stepsOf(db), ['order'], 'today: the order step stays, with nothing before it')
  assert.equal(qualified(db).qualified_at, null)
})

test('WatchedStaysWatched breaks: watched in one tab and “couldn’t play” in another at the same moment ends as couldn’t play (nobody is locked out)', async () => {
  // today-welcome.cfg's shortest trace (7 steps). Ann has the welcome page open on her laptop and her
  // phone. The laptop saves "watched"; the phone, which can't play the file, saves "couldn't play".
  // The phone's save read her row before the laptop's landed, so it overwrites "watched".
  const db = world({ video: V1, views: [{ pro_user_id: ANN, contractor_id: M, started_at: ago(90), done_at: null, outcome: null, watched_seconds: null, video_url: null }] })
  const ann = await browserOf(ANN)
  const phone = holdAt(db, ({ table, op, query }) => table === 'contractor_intro_views' && op === 'upsert' && query.payload?.[0]?.outcome === 'could_not_play')
  const fromPhone = asBrowser(ann, () => actions.finishIntroVideo({ couldNotPlay: true, url: V1.url }))
  await phone.reached
  const fromLaptop = await asBrowser(ann, () => actions.finishIntroVideo({ watched: 60, url: V1.url }))
  assert.equal(fromLaptop.ok, true)
  phone.release()
  assert.equal((await fromPhone).ok, true)
  const row = db.tables.contractor_intro_views.find((v) => v.pro_user_id === ANN)
  assert.equal(row.outcome, 'could_not_play', 'today: the later save wins')
  const state = await asBrowser(ann, () => getViewerState())
  assert.equal(await needsWelcome(state.viewer), false, 'either way she is in her portal')
  assert.deepEqual(stepsOf(db), ['video'], 'and the laptop’s watch finished the company’s video step')
})

test('NobodyLockedOut holds: the welcome video replaced or removed while someone watches never keeps them out', async () => {
  // today-lockout.cfg. Ann's page plays V1; staff replace it with V2: her save is refused ("Reload")
  // and the redirect still applies; after a reload she watches V2 and is in. Bob's page plays V2;
  // staff remove the video: his save says there's nothing to save, and nobody is sent to the welcome page.
  const db = world({ video: V1, views: [{ pro_user_id: ANN, contractor_id: M, started_at: ago(90), done_at: null, outcome: null, watched_seconds: null, video_url: null }] })
  const [ann, bob] = [await browserOf(ANN), await browserOf(BOB)]
  const annViewer = async () => (await asBrowser(ann, () => getViewerState())).viewer
  assert.equal(await needsWelcome(await annViewer()), true)
  db.tables.accelerator_program[0].intro_video = V2
  const stale = await asBrowser(ann, () => actions.finishIntroVideo({ watched: 60, url: V1.url }))
  assert.match(stale.error, /changed\. Reload/)
  assert.equal(await needsWelcome(await annViewer()), true)
  assert.equal((await asBrowser(ann, () => actions.finishIntroVideo({ watched: 60, url: V2.url }))).ok, true)
  assert.equal(await needsWelcome(await annViewer()), false, 'Ann is in')

  const bobViewer = async () => (await asBrowser(bob, () => getViewerState())).viewer
  assert.equal(await needsWelcome(await bobViewer()), true)
  db.tables.accelerator_program[0].intro_video = null
  assert.equal(await needsWelcome(await bobViewer()), false, 'no video: nobody is sent to the welcome page')
  assert.equal((await asBrowser(bob, () => actions.finishIntroVideo({ watched: 60, url: V2.url }))).ok, true)
})

test('View as records nothing: staff viewing a real contractor can press every onboarding button, and no step, Qualified or video view is saved', async () => {
  // Outside the model (View as never counts, onboardingCounts). Staff open View as of M, which has
  // done every step but the warranty and has a welcome video.
  const db = world({ video: V1, steps: ALL_STEPS().filter((s) => s.step !== 'warranty') })
  globalThis.__ct.jar = new Map()
  assert.ok(await startViewAs(STAFF, { contractorId: M }))
  const viewer = (await getViewerState()).viewer
  assert.ok(viewer.viewAs, 'staff are in View as')
  assert.equal(await needsWelcome(viewer), false, 'staff are never sent to the welcome page')
  assert.equal((await actions.startIntroVideo()).ok, true, 'nothing to note')
  for (const [name, run] of [
    ['video', () => actions.finishIntroVideo({ watched: 90, url: V1.url })],
    ['page', () => actions.confirmOnboardingStep('page')],
    ['order', () => actions.placePracticeOrder()],
    ['warranty', () => actions.registerPracticeWarranty(WARRANTY)],
    ['finish', () => actions.finishOnboarding()],
  ]) {
    const r = await run()
    assert.equal(r.ok, false, name)
    assert.match(r.error, /viewing as/i, name)
  }
  assert.deepEqual(stepsOf(db), ['order', 'page', 'quote'], 'the steps are as they were')
  assert.equal(db.tables.contractor_onboarding.length, 0, 'not Qualified')
  assert.equal(db.tables.contractor_intro_views.length, 0, 'no video view saved for anyone')
  assert.equal(db.tables.warranty_registrations.length + db.tables.quotes.length + db.tables.outbox.length + globalThis.__ct.mail.length, 0, 'nothing real')
})
