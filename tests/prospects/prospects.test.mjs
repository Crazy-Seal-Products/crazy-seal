// Prospects (Admin > Marketing > Prospects): cleaning the owner's list (src/lib/prospects/parse.ts),
// the fit guess (fit.ts), the stage rules (stages.ts, the same rule as prospect_research_stage in
// 069_prospects.sql) and who may change a prospect (actions.ts). The SQL functions themselves run
// against a real Postgres when the migration is tested (scripts/test-migrations.mjs) and by hand.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setup } from '../helpers.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'publishable'

const parse = await import('@/lib/prospects/parse')
const { scoreFit, tierFor, STRONG, POSSIBLE } = await import('@/lib/prospects/fit')
const stages = await import('@/lib/prospects/stages')
const { readFlow, flowHref } = await import('@/lib/prospects/flow')
const { logResearch, moveProspect, claimNextProspect, setDoNotContact } = await import('@/lib/prospects/actions')
const { DEFAULT_PERMISSIONS } = await import('@/lib/portal/admin/sections')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')

// ─── Cleaning the list ───────────────────────────────────────────────────────────────────────

test('garbled characters from the spreadsheet are turned back, and clean text is left alone', () => {
  assert.equal(parse.fixGarbled('Abeâ€™s Roofing LLC'), 'Abe’s Roofing LLC')
  assert.equal(parse.fixGarbled('02Hero Construction â€“ Roofing'), '02Hero Construction – Roofing')
  assert.equal(parse.fixGarbled('212Â° Construction Group'), '212° Construction Group')
  assert.equal(parse.fixGarbled('bayamÃ³n'), 'bayamón')
  assert.equal(parse.fixGarbled('Opens 8â€¯AM'), 'Opens 8 AM')
  assert.equal(parse.fixGarbled('Crème Roofing'), 'Crème Roofing', 'real accents stay')
  assert.equal(parse.fixGarbled('Plain Roofing Co'), 'Plain Roofing Co')
})

test('addresses give the state, ZIP and town, in any case the list wrote them', () => {
  assert.deepEqual(parse.parseAddress('605 e central, lorena, tx 76655'), { address: '605 E Central, Lorena, TX 76655', city: 'Lorena', state: 'TX', zip: '76655' })
  assert.deepEqual(parse.parseAddress('4695 18th St E, Bradenton, FL 34203'), { address: '4695 18th St E, Bradenton, FL 34203', city: 'Bradenton', state: 'FL', zip: '34203' })
  assert.deepEqual(parse.parseAddress('Fort Lauderdale, FL'), { address: 'Fort Lauderdale, FL', city: 'Fort Lauderdale', state: 'FL', zip: null })
  assert.equal(parse.parseAddress('302 calle 13 nw, san juan, 00920, puerto rico').state, 'PR')
  assert.equal(parse.parseAddress('ESTATE THOMAS, 9378, Charlotte Amalie, 00802, U.S. Virgin Islands').state, 'VI')
  assert.deepEqual(parse.parseAddress('Opens 8â€¯AM Sat'), { address: null, city: null, state: null, zip: null }, 'opening hours are not an address')
  assert.equal(parse.parseAddress('3006 16th St').state, null)
  assert.equal(parse.parseAddress('123 Main St, Springfield, ZZ 12345').state, null, 'not a state code')
})

test('phones: one format, and the area code’s state for a list row with no address', () => {
  assert.equal(parse.formatPhone('254.881.1733'), '(254) 881-1733')
  assert.equal(parse.formatPhone('+1 (954) 406-6626'), '(954) 406-6626')
  assert.equal(parse.formatPhone('ext 12'), 'ext 12')
  assert.equal(parse.formatPhone(''), null)
  assert.equal(parse.stateFromPhone('(512) 555-0100'), 'TX')
  assert.equal(parse.stateFromPhone('(787) 555-0100'), 'PR')
  assert.equal(parse.stateFromPhone('(800) 555-0100'), null, 'toll-free numbers have no state')
  assert.equal(parse.stateFromPhone('555-0100'), null)
})

test('contacts: one key per person, and owners with their own email first', () => {
  const owner = { full_name: 'Pat Owner', position: 'Owner', level: 1, email: 'pat@abc.com', email_kind: 'work', linkedin_url: null, linkedin_match: null, source: 'Website' }
  const pm = { full_name: 'Sam PM', position: 'Project Manager', level: 6, email: null, email_kind: null, linkedin_url: 'https://www.linkedin.com/in/sam', linkedin_match: 'domain', source: 'LinkedIn' }
  const inbox = { full_name: null, position: null, level: null, email: 'info@abc.com', email_kind: 'shared', linkedin_url: null, linkedin_match: null, source: 'Website' }
  const gmailOwner = { ...owner, full_name: 'Al Owner', email: 'al@gmail.com', email_kind: 'personal' }
  assert.deepEqual([inbox, pm, gmailOwner, owner].sort(parse.compareContacts).map((c) => c.full_name ?? c.email), ['Pat Owner', 'Al Owner', 'Sam PM', 'info@abc.com'])
  assert.equal(parse.contactKey(owner), 'pat@abc.com')
  assert.equal(parse.contactKey(pm), 'li:https://www.linkedin.com/in/sam')
  assert.equal(parse.contactKey({ ...pm, linkedin_url: null }), 'name:sam pm|project manager')
  assert.equal(parse.emailKind('business', 'Personal'), 'work')
  assert.equal(parse.emailKind('company', 'Generic'), 'shared')
  assert.equal(parse.emailKind('personal', 'Personal'), 'personal')
  assert.equal(parse.parseLevel('6 manager / supervisor'), 6)
  assert.equal(parse.cleanLinkedin('linkedin.com/in/x'), 'https://linkedin.com/in/x')
  assert.equal(parse.cleanLinkedin('https://evil.example/in/x'), null)
  assert.equal(parse.cleanWebsite('javascript:alert(1)'), null)
  assert.equal(parse.cleanWebsite('abcroofing.com'), 'https://abcroofing.com/')
})

// ─── The fit guess ───────────────────────────────────────────────────────────────────────────

const company = (over = {}) => ({ name: 'ABC Roofing', domain: 'abcroofing.com', category: 'roofing contractor', services: ['roofing'], homeTrade: 'roofing', employees: null, positions: [], contacts: 1, linkedinMatched: 0, ...over })

test('a commercial flat-roof contractor guesses Strong, with the reasons why', () => {
  const r = scoreFit(company({ name: 'Highland Commercial Roofing', employees: 51, positions: ['Commercial Estimator', 'Owner'], contacts: 12, linkedinMatched: 4 }))
  assert.equal(r.fit, 'strong')
  assert.equal(r.score, 100)
  assert.ok(r.reasons.includes('says_commercial') && r.reasons.includes('staff_50') && r.reasons.includes('commercial_title'))
  assert.equal(scoreFit(company({ name: 'Lone Star TPO & EPDM Systems' })).fit, 'strong', 'flat-roof words alone are enough')
})

test('homes-only roofers and other trades guess Unlikely; a plain roofer is not Strong', () => {
  assert.equal(scoreFit(company({ name: 'Smith Home Exteriors', services: ['roofing', 'siding', 'gutters', 'windows_doors'], employees: 3 })).fit, 'unlikely')
  const hvac = scoreFit(company({ name: 'Cool Air & Roofing', category: 'hvac contractor', homeTrade: 'hvac' }))
  assert.ok(hvac.reasons.includes('other_trade'))
  assert.equal(hvac.fit, 'unlikely')
  assert.notEqual(scoreFit(company()).fit, 'strong')
  // A bigger roofing crew with estimators is worth a look even without the words.
  assert.equal(scoreFit(company({ employees: 30, positions: ['Estimator', 'Project Manager'], contacts: 10, linkedinMatched: 2 })).fit, 'strong')
})

test('the website name only counts long, unmistakable words ("outpost" is not TPO)', () => {
  assert.ok(!scoreFit(company({ name: 'Outpost Roofing', domain: 'outpostroofing.com' })).reasons.includes('says_flat'))
  assert.ok(scoreFit(company({ name: 'Bob’s Roofing', domain: 'bobscommercialroofing.com' })).reasons.includes('says_commercial'))
  assert.ok(!scoreFit(company({ name: 'Flatirons Roofing' })).reasons.includes('says_flat'))
})

test('scores stay 0 to 100 and the tiers follow the cut-offs', () => {
  assert.equal(tierFor(STRONG), 'strong')
  assert.equal(tierFor(STRONG - 1), 'possible')
  assert.equal(tierFor(POSSIBLE), 'possible')
  assert.equal(tierFor(POSSIBLE - 1), 'unlikely')
  const low = scoreFit(company({ name: 'Handyman Home Remodel Storm', category: 'handyman/handywoman/handyperson', services: ['roofing', 'siding', 'gutters', 'painting', 'flooring'], employees: 1, homeTrade: 'plumbing' }))
  assert.equal(low.score, 0)
})

// ─── Stages and the research form ────────────────────────────────────────────────────────────

test('saving research moves a company only while it is still being checked (as 069 does)', () => {
  const expect = {
    new: { good_fit: 'good_fit', need_info: 'researching', not_fit: 'not_fit' },
    researching: { good_fit: 'good_fit', need_info: 'researching', not_fit: 'not_fit' },
    good_fit: { good_fit: 'good_fit', need_info: 'researching', not_fit: 'not_fit' },
    not_fit: { good_fit: 'good_fit', need_info: 'researching', not_fit: 'not_fit' },
    reached_out: { good_fit: 'reached_out', need_info: 'reached_out', not_fit: 'reached_out' },
    talking: { good_fit: 'talking', need_info: 'talking', not_fit: 'talking' },
    won: { good_fit: 'won', need_info: 'won', not_fit: 'won' },
  }
  for (const [stage, byVerdict] of Object.entries(expect)) for (const [verdict, to] of Object.entries(byVerdict)) assert.equal(stages.stageAfterResearch(stage, verdict), to, `${stage} + ${verdict}`)
})

test('findings keep only known answers', () => {
  assert.deepEqual(stages.cleanFindings({ commercial: 'yes', flat: 'maybe', systems: ['tpo', 'tpo', 'x'], website_dead: true, extra: 1 }), { commercial: 'yes', systems: ['tpo'], website_dead: true })
  assert.deepEqual(stages.cleanFindings('nope'), {})
})

test('last checked: green to 90 days, amber to a year, red after', () => {
  const now = Date.parse('2026-12-14T12:00:00Z')
  const daysAgo = (d) => new Date(now - d * 86_400_000).toISOString()
  assert.equal(stages.freshness(null, now), 'never')
  assert.equal(stages.freshness(daysAgo(10), now), 'fresh')
  assert.equal(stages.freshness(daysAgo(200), now), 'aging')
  assert.equal(stages.freshness(daysAgo(400), now), 'stale')
})

test('the research flow’s address keeps only filters it knows', () => {
  assert.deepEqual(readFlow({ flow: '1', state: 'tx', fit: 'strong', size: '25', people: 'decision', skip: '4.5.x.-1' }), {
    on: true,
    filters: { state: 'TX', fit: 'strong', size: '25', people: 'decision' },
    skip: [4, 5],
  })
  assert.deepEqual(readFlow({ state: 'Texas', fit: 'great', size: '7' }).filters, { state: '', fit: '', size: '', people: '' })
  assert.equal(flowHref(12, { state: 'TX', fit: '' }, [3, 4]), '/portal/admin/prospects/12/?flow=1&state=TX&skip=3.4')
  assert.equal(stages.prospectId('12abc'), null)
  assert.equal(stages.prospectId('0'), null)
  assert.equal(stages.prospectId('41125'), 41125)
})

// ─── Who may change a prospect ───────────────────────────────────────────────────────────────

function world() {
  clearAdminCache()
  const calls = []
  const record = (name) => (args) => {
    calls.push({ name, args })
    if (name === 'prospect_claim_next') return 7
    return { ok: true, stage: 'good_fit', previous: 'new', id: 1 }
  }
  const db = setup({
    tables: { staff: [], admin_role_permissions: [], admin_access_log: [] },
    functions: Object.fromEntries(['prospect_log_research', 'prospect_set_stage', 'prospect_claim_next', 'prospect_set_do_not_contact'].map((n) => [n, record(n)])),
  })
  const person = (role, name) => {
    const row = { id: randomUUID(), auth_user_id: `auth-${randomUUID()}`, name, email: `${name.toLowerCase()}@crazyseal.com`, role, is_active: true }
    db.tables.staff.push(row)
    return row
  }
  return { db, calls, staff: person('staff', 'Mia'), rep: person('sales_rep', 'Sam') }
}
const signIn = (row) => (globalThis.__cs.staffUserId = row.auth_user_id)
const redirected = (fn) =>
  fn().then(
    () => null,
    (err) => err.redirectTo ?? Promise.reject(err),
  )

test('Prospects is for Admins and Staff out of the box, not Sales reps', () => {
  assert.ok(DEFAULT_PERMISSIONS.admin.includes('prospects'))
  assert.ok(DEFAULT_PERMISSIONS.staff.includes('prospects'))
  assert.ok(!DEFAULT_PERMISSIONS.sales_rep.includes('prospects'))
})

test('a Sales rep can’t save research, move, hold or flag a prospect', async () => {
  const { calls, rep } = world()
  signIn(rep)
  for (const call of [() => logResearch(1, { verdict: 'good_fit' }), () => moveProspect(1, 'won', null, null), () => claimNextProspect({}), () => setDoNotContact(1, true)]) {
    assert.equal(await redirected(call), '/portal/admin/no-access/?section=prospects')
  }
  assert.equal(calls.length, 0)
})

test('research is checked before it reaches the database, and saved as the signed-in person', async () => {
  const { calls, staff } = world()
  signIn(staff)
  assert.equal((await logResearch(1, { verdict: 'not_fit' })).ok, false, 'Not a fit needs a reason')
  assert.equal((await logResearch(1, { verdict: 'maybe' })).ok, false)
  assert.equal((await logResearch(1, { verdict: 'good_fit', employees: '2.5' })).ok, false)
  assert.equal((await logResearch(1, { verdict: 'good_fit', linkedinUrl: 'https://example.com/x' })).ok, false, 'LinkedIn page must be on linkedin.com')
  assert.equal((await logResearch('1;drop', { verdict: 'good_fit' })).ok, false)
  assert.equal(calls.length, 0)

  const r = await logResearch(41125, {
    verdict: 'good_fit',
    checked: ['website', 'website', 'hacked'],
    findings: { commercial: 'yes', systems: ['tpo', 'nope'] },
    employees: '1,200',
    linkedinUrl: 'linkedin.com/company/abc',
    notes: '  TPO warehouses  ',
    checkAgainOn: '2027-01-01',
  })
  assert.equal(r.ok, true)
  assert.equal(r.message, 'Saved. Moved to Good fit.')
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].args, {
    p_prospect: 41125,
    p_entry: {
      verdict: 'good_fit',
      not_fit_reason: null,
      checked: ['website'],
      findings: { commercial: 'yes', systems: ['tpo'] },
      employees: 1200,
      linkedin_url: 'https://linkedin.com/company/abc',
      notes: 'TPO warehouses',
      proof_url: null,
      check_again_on: null,
    },
    p_actor: { email: 'mia@crazyseal.com', name: 'Mia' },
  })
})

test('a move says where the company went, and Not a fit needs a reason', async () => {
  const { calls, staff } = world()
  signIn(staff)
  assert.equal((await moveProspect(1, 'not_fit', null, 'good_fit')).ok, false)
  assert.equal((await moveProspect(1, 'nowhere', null, null)).ok, false)
  assert.equal(calls.length, 0)
  assert.equal((await moveProspect(1, 'not_fit', 'too_small', 'good_fit')).ok, true)
  assert.deepEqual(calls[0].args.p_reason, 'too_small')
  assert.equal(calls[0].args.p_expect, 'good_fit')
  const next = await claimNextProspect({ state: 'tx', fit: 'strong', size: '7', people: 'decision' }, [3, 'x', 4])
  assert.deepEqual(next, { ok: true, id: 7 })
  assert.deepEqual(calls[1].args.p_filters, { state: null, fit: 'strong', size: null, people: 'decision' }, 'unknown filter values are dropped')
  assert.deepEqual(calls[1].args.p_skip, [3, 4])
})

test('search finds a phone however it’s typed, and straight or curly apostrophes', async () => {
  const { searchTerm } = await import('@/lib/prospects/data')
  assert.equal(searchTerm('(626) 856-2076'), '6268562076')
  assert.equal(searchTerm('+1 626.856.2076'), '6268562076')
  assert.equal(searchTerm('Abe’s roofing'), "abe's roofing")
  assert.equal(searchTerm('a,b)(c'), 'a b c', 'nothing that could break a filter gets through')
})

test('a check saved after the page opened stops the save and says who; a Do not contact company can’t be reached out to', async () => {
  const { db, staff } = world()
  signIn(staff)
  const at = new Date(Date.now() - 120_000).toISOString()
  db.functions.prospect_log_research = () => ({ ok: false, reason: 'checked_since', by: 'Ann Lee', at, verdict: 'good_fit' })
  const r = await logResearch(5, { verdict: 'not_fit', notFitReason: 'too_small', seenCheckedAt: null })
  assert.equal(r.ok, false)
  assert.equal(r.stale, true)
  assert.match(r.error, /^Ann Lee saved a check on this 2m ago \(Good fit\), after you opened it/)
  db.functions.prospect_set_stage = () => ({ ok: false, reason: 'do_not_contact' })
  assert.match((await moveProspect(5, 'reached_out', null, 'good_fit')).error, /asked not to be contacted/)
})
