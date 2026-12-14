// Replays the Prospects model's paths (docs/statecharts/prospects) against Crazy Seal's real
// Prospects code: the server actions behind Research next, Skip, Save, the stage menu and Do not
// contact, and keepHold (src/lib/prospects/actions.ts), with each company's page read as the page
// reads it (getProspect in src/lib/prospects/data.ts; heldByMe as prospects/[id]/page.tsx works it
// out). A fake database runs migration 069's functions as their JavaScript copies
// (prospects.fakes.mjs). Several people act at once (asStaff, staff-admin.fakes.mjs), each signed
// in with the sections their role has by default (DEFAULT_PERMISSIONS). Twenty minutes pass with
// node:test's mock timers.
//
// "holds" tests assert a rule. "breaks" tests assert what the code does today on the model's trace
// (they fail once it changes). "witness" tests play a path the owner was told can happen.
// Run with: node --import ./staff-admin.register.mjs --test prospects.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'

process.env.SUPABASE_SECRET_KEY = 'replay-only-secret'

const { asStaff } = await import('./staff-admin.fakes.mjs')
const { createProspectDb, prospect } = await import('./prospects.fakes.mjs')
const { DEFAULT_PERMISSIONS } = await import('@/lib/portal/admin/sections')
const { claimNextProspect, keepHold, logResearch, moveProspect, setDoNotContact } = await import('@/lib/prospects/actions')
const { getProspect } = await import('@/lib/prospects/data')
const { stageAfterResearch } = await import('@/lib/prospects/stages')

const X = 101 // the better fit guess: first in the queue
const Y = 102
const person = (email, name, role) => ({ email, name, role, via: 'staff', sections: [...DEFAULT_PERMISSIONS[role]] })
const Ann = person('ann@crazyseal.com', 'Ann Lee', 'staff')
const Ben = person('ben@crazyseal.com', 'Ben Ortiz', 'admin')
const Rex = person('rex@crazyseal.com', 'Rex Hall', 'sales_rep')

function world(t, rows = [prospect(X, 'Mesa Flat Roofs', 80), prospect(Y, 'Desert TPO', 60)]) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-14T15:00:00Z') })
  const db = createProspectDb(rows)
  globalThis.__sa = { db, admin: null, mail: [], after: [] }
  return db
}
const row = (db, id) => db.rows('prospects').find((r) => r.id === id)
const minutes = (t, n) => t.mock.timers.tick(n * 60_000)

/** The company's page as the server draws it for this person: what the form and the hold notes use. */
async function page(who, id) {
  const { prospect: p } = await asStaff(who, () => getProspect(id))
  const now = new Date().getTime()
  const live = Boolean(p.claimed_until && new Date(p.claimed_until).getTime() > now)
  return { id, stage: p.stage, seenCheckedAt: p.last_checked_at, heldByMe: live && p.claimed_by_email === who.email, heldByOther: live && p.claimed_by_email !== who.email ? p.claimed_by_name : null }
}
/** Save on the research form, as ResearchForm sends it (seenCheckedAt: when the page said it was last checked). */
const save = (who, pg, verdict, notFitReason) =>
  asStaff(who, () => logResearch(pg.id, { verdict, notFitReason, checked: ['website', 'maps'], findings: { commercial: 'yes' }, notes: `${who.name}'s check`, seenCheckedAt: pg.seenCheckedAt }))
const next = (who, skip = []) => asStaff(who, () => claimNextProspect({}, skip))
const research = (db) => db.rows('prospect_log').filter((e) => e.kind === 'research').map((e) => `${e.author_name}: ${e.verdict}${e.stage_to ? ` (${e.stage_from} -> ${e.stage_to})` : ''}`)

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

// ─── Research next and its holds ───

test('holds NeverSameCompanyWhileHeld: two people press Research next at once and get different companies', async (t) => {
  const db = world(t)
  meetAt(db, 2, (q) => q.table === 'rpc:prospect_claim_next')
  const [a, b] = await Promise.all([next(Ann), next(Ben)])
  assert.ok(a.ok && b.ok)
  assert.deepEqual(new Set([a.id, b.id]), new Set([X, Y]))
  assert.equal(row(db, a.id).claimed_by_email, Ann.email)
  assert.equal(row(db, b.id).claimed_by_email, Ben.email)
  // While both holds are live, a third press finds nothing left.
  assert.equal((await next(Ann, [a.id])).ok, false)
})

test('holds OneLiveHoldEach: Skip lets go of the company passed over', async (t) => {
  const db = world(t)
  assert.deepEqual(await next(Ann), { ok: true, id: X })
  assert.deepEqual(await next(Ann, [X]), { ok: true, id: Y })
  assert.equal(row(db, X).claimed_by_email, null)
  assert.equal(row(db, Y).claimed_by_email, Ann.email)
  assert.deepEqual(await next(Ben), { ok: true, id: X }, 'X is free for the next person')
})

test('witness ExpiredHoldNeverTaken, then NoSaveOverAnotherLiveHold: the first holder’s late save lands, and the new holder is told before theirs does', async (t) => {
  const db = world(t)
  // Ann gets X and its page opens with the hold hers.
  assert.deepEqual(await next(Ann), { ok: true, id: X })
  const annPage = await page(Ann, X)
  assert.equal(annPage.heldByMe, true)
  // Her computer sleeps: no keepHold for 21 minutes. Ben presses Research next and gets X.
  minutes(t, 21)
  assert.deepEqual(await next(Ben), { ok: true, id: X })
  const benPage = await page(Ben, X)
  assert.equal(benPage.heldByMe, true)
  // Ann's form wakes up: keepHold doesn't take it back from Ben.
  assert.deepEqual(await asStaff(Ann, () => keepHold(X)), { ok: false })
  assert.equal(row(db, X).claimed_by_email, Ben.email)
  // Ann saves from her page (never checked when it opened): it lands, and Ben's hold goes with it.
  assert.deepEqual(await save(Ann, annPage, 'good_fit'), { ok: true, stage: 'good_fit', message: 'Saved. Moved to Good fit.' })
  assert.equal(row(db, X).claimed_by_email, null)
  // Ben saves from his page: refused, told who checked it and when; nothing written.
  const refused = await save(Ben, benPage, 'not_fit', 'too_small')
  assert.equal(refused.ok, false)
  assert.equal(refused.stale, true)
  assert.match(refused.error, /^Ann Lee saved a check on this .* \(Good fit\), after you opened it\. Look at the Research log tab, then press Save again to add yours\.$/)
  assert.deepEqual(research(db), ['Ann Lee: good_fit (new -> good_fit)'])
  // His page comes back with Ann's check (the action revalidates it); Save again adds his after hers.
  const again = await save(Ben, await page(Ben, X), 'not_fit', 'too_small')
  assert.deepEqual(again, { ok: true, stage: 'not_fit', message: 'Saved. Moved to Not a fit.' })
  assert.deepEqual(research(db), ['Ann Lee: good_fit (new -> good_fit)', 'Ben Ortiz: not_fit (good_fit -> not_fit)'])
  // EveryVerdictLogged: the company shows the latest line's verdict.
  assert.equal(row(db, X).verdict, 'not_fit')
  assert.equal(row(db, X).not_fit_reason, 'too_small')
})

test('holds SaveSeesTheLatestCheck: when the new holder saves first, the first holder’s late save is refused', async (t) => {
  const db = world(t)
  await next(Ann)
  const annPage = await page(Ann, X)
  minutes(t, 21)
  await next(Ben)
  assert.equal((await save(Ben, await page(Ben, X), 'need_info')).ok, true)
  const late = await save(Ann, annPage, 'good_fit')
  assert.equal(late.ok, false)
  assert.match(late.error, /^Ben Ortiz saved a check on this .* \(Need more info\), after you opened it/)
  assert.deepEqual(research(db), ['Ben Ortiz: need_info (new -> researching)'])
  assert.equal(row(db, X).verdict, 'need_info')
})

test('keepHold renews a hold that ran out when nobody took it, so Research next still skips it', async (t) => {
  const db = world(t)
  await next(Ann)
  minutes(t, 25)
  assert.deepEqual(await asStaff(Ann, () => keepHold(X)), { ok: true })
  assert.equal(Date.parse(row(db, X).claimed_until), Date.now() + 20 * 60_000)
  assert.deepEqual(await next(Ben), { ok: true, id: Y })
})

// ─── Stages ───

test('holds MovesOnlyFromTheStageSeen and NoContactWhileDoNotContact', async (t) => {
  const db = world(t, [prospect(X, 'Mesa Flat Roofs', 80, { stage: 'good_fit', verdict: 'good_fit', last_checked_at: '2026-12-14T14:00:00.000Z', last_checked_by: 'Ann Lee', checks_count: 1 })])
  const annPage = await page(Ann, X)
  const benPage = await page(Ben, X)
  assert.equal((await asStaff(Ann, () => moveProspect(X, 'reached_out', null, annPage.stage))).ok, true)
  const stale = await asStaff(Ben, () => moveProspect(X, 'not_fit', 'too_small', benPage.stage))
  assert.deepEqual(stale, { ok: false, stale: true, stage: 'reached_out', error: 'Someone just moved it to Reached out. Look again.' })
  assert.equal(row(db, X).stage, 'reached_out')
  // Undo of Ann's move expects the stage it moved to.
  assert.equal((await asStaff(Ann, () => moveProspect(X, 'good_fit', null, 'reached_out'))).ok, true)
  assert.equal((await asStaff(Ben, () => setDoNotContact(X, true))).ok, true)
  const contact = await asStaff(Ann, () => moveProspect(X, 'reached_out', null, 'good_fit'))
  assert.equal(contact.ok, false)
  assert.match(contact.error, /asked not to be contacted/)
  assert.deepEqual(
    db.rows('prospect_log').map((e) => `${e.kind} ${e.stage_from ?? ''}->${e.stage_to ?? ''} ${e.notes ?? ''}`.trim()),
    ['stage good_fit->reached_out', 'stage reached_out->good_fit', 'note -> Marked do not contact.'],
  )
})

test('breaks SaveMovesAsShown: research saved from a page that is behind says "Saved." and leaves the company where someone else moved it', async (t) => {
  // today.cfg's shortest trace: Ann opens X in Good fit; her form says "Saving moves it to Not a fit".
  // Ben moves X to Reached out. Ann saves Not a fit: the check lands (no check was saved since),
  // research doesn't move a company being contacted, and she's told only "Saved."
  const db = world(t, [prospect(X, 'Mesa Flat Roofs', 80, { stage: 'good_fit', verdict: 'good_fit', last_checked_at: '2026-12-14T14:00:00.000Z', last_checked_by: 'Ben Ortiz', checks_count: 1 })])
  const annPage = await page(Ann, X)
  assert.equal(stageAfterResearch(annPage.stage, 'not_fit'), 'not_fit', 'what her form shows')
  assert.equal((await asStaff(Ben, () => moveProspect(X, 'reached_out', null, 'good_fit'))).ok, true)
  assert.deepEqual(await save(Ann, annPage, 'not_fit', 'not_interested'), { ok: true, stage: 'reached_out', message: 'Saved.' })
  assert.equal(row(db, X).stage, 'reached_out')
  assert.equal(row(db, X).verdict, 'not_fit', 'Reached out, with a Not a fit verdict')
})

test('breaks NextOnlyUnchecked: a checked company moved back to Not checked is handed out by Research next again', async (t) => {
  const db = world(t, [prospect(X, 'Mesa Flat Roofs', 80)])
  await next(Ann)
  assert.equal((await save(Ann, await page(Ann, X), 'need_info')).ok, true)
  assert.equal((await asStaff(Ben, () => moveProspect(X, 'new', null, 'researching'))).ok, true)
  assert.deepEqual(await next(Ben), { ok: true, id: X })
  assert.equal(row(db, X).checks_count, 1, 'it has a check: not "nobody has checked yet"')
})

// ─── Who can reach it ───

test('holds RepsExcluded: a Sales rep is sent away from every Prospects action, and nothing is written', async (t) => {
  const db = world(t)
  assert.ok(!Rex.sections.includes('prospects'))
  for (const call of [() => claimNextProspect({}), () => logResearch(X, { verdict: 'good_fit' }), () => moveProspect(X, 'won', null, 'new'), () => setDoNotContact(X, true), () => keepHold(X)]) {
    await assert.rejects(asStaff(Rex, call), (err) => err.redirectedTo === '/portal/admin/no-access/?section=prospects')
  }
  assert.equal(db.log.length, 0, 'no query ran')
})
