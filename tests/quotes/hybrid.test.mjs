// Hybrid installs (2026-12-08): part of the roof direct to deck, the rest over the existing roof. The
// split is saved in quotes.inputs, so a saved quote reads back, reprices and prints the same way; quotes
// saved before keep reading exactly as they did. The engine's numbers are in docs/pricing/engine-check.mjs.
import test from 'node:test'
import assert from 'node:assert/strict'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'publishable'

const { normalizeInputs } = await import('@/lib/quotes/data')
const { parseRoofInputs, roofSummary, materialsFor, hybridSplit } = await import('@/lib/pricing/engine')
const { DEFAULT_COVERAGE } = await import('@/lib/pricing/types')
const { defaultScope, defaultItems } = await import('@/lib/quotes/proposal')
const { cleanPublicQuote, quoteLeadRow } = await import('@/lib/quotes/public')
const { quoteBuyerEmail, quoteStaffEmail } = await import('@/lib/quotes/emails')

const RV = { application: 'rv', installMethod: 'hybrid', color: 'White', rvLengthFt: 38, deckLengthFt: 8, seamsFt: 40 }
const FLAT = { application: 'commercial', installMethod: 'hybrid', color: 'Gray', sqft: 2400, deckSqft: 400, seamsFt: 0 }

test('quotes saved before hybrids read back exactly as they did, with no direct-to-deck part', () => {
  assert.deepEqual(normalizeInputs({ application: 'rv', installMethod: 'over-existing', sqft: null, rvLengthFt: 32, seamsFt: 0, color: 'White' }), {
    application: 'rv', installMethod: 'over-existing', sqft: null, rvLengthFt: 32, seamsFt: 0, color: 'White', roofType: null,
  })
  // An older row's other key names, as before.
  assert.deepEqual(normalizeInputs({ type: 'commercial', method: 'direct-to-deck', square_feet: 1200, seams: 80, colour: 'tan' }), {
    application: 'commercial', installMethod: 'direct-to-deck', sqft: 1200, rvLengthFt: null, seamsFt: 80, color: 'Tan', roofType: null,
  })
  // A stray direct-to-deck number on a quote that isn't a hybrid is ignored.
  assert.equal('deckLengthFt' in normalizeInputs({ application: 'rv', installMethod: 'over-existing', rvLengthFt: 32, deckLengthFt: 8 }), false)
})

test('a saved hybrid reads back with its split, so it summarizes and prices the same every time', () => {
  for (const answers of [RV, FLAT]) {
    const parsed = parseRoofInputs(answers)
    assert.ok(!('error' in parsed), parsed.error)
    // What jsonb gives back: the same values, no key order.
    const saved = normalizeInputs(JSON.parse(JSON.stringify(parsed)))
    assert.equal(saved.installMethod, 'hybrid')
    assert.equal(roofSummary(saved), roofSummary(parsed))
    assert.deepEqual(materialsFor(saved, DEFAULT_COVERAGE), materialsFor(parsed, DEFAULT_COVERAGE))
    assert.deepEqual(hybridSplit(saved), hybridSplit(parsed))
    // And it parses again (the portal's Edit quote sends it back) to the same answers.
    assert.deepEqual(parseRoofInputs(saved), parsed)
  }
  assert.equal(roofSummary(normalizeInputs(RV)), '38 ft RV (304 sq ft), hybrid: 8 ft direct to deck, 30 ft over the existing roof, White, 40 ft of seams')
})

test('the proposal\'s scope of work says which part goes direct to deck; its labor lines are as before', () => {
  const rv = parseRoofInputs(RV)
  assert.match(defaultScope(rv), /^Restore the 38 ft RV roof with the Crazy Seal roof system, directly over the bare wood decking on 8 ft of it, where the old roof comes off, and over the existing roof on the other 30 ft: clean and prep/)
  assert.match(defaultScope(parseRoofInputs(FLAT)), /directly over the bare wood decking on 400 sq ft of it, where the old roof comes off, and over the existing roof on the other 2,000 sq ft: /)
  assert.match(defaultScope(parseRoofInputs({ ...RV, installMethod: 'over-existing' })), /, over the existing roof, with no tear-off: /, 'unchanged for the other methods')
  assert.deepEqual(
    defaultItems(rv).map((i) => [i.component, i.quantity, i.unit]),
    [['prep', 304, 'sq ft'], ['repairs', 40, 'ln ft'], ['coating', 304, 'sq ft']],
  )
})

test('the website builder checks the direct-to-deck part, and the lead and emails say how it splits', async () => {
  const base = { name: 'Dana Lopez', email: 'dana@example.com' }
  assert.match(cleanPublicQuote({ ...base, inputs: { ...RV, deckLengthFt: 38 } }).error, /must be shorter than the whole RV \(38 ft\)/)
  assert.match(cleanPublicQuote({ ...base, inputs: { ...RV, deckLengthFt: '' } }).error, /^Enter how many feet of the RV go direct to deck/)
  const req = cleanPublicQuote({ ...base, inputs: RV })
  assert.equal(req.inputs.deckLengthFt, 8)
  assert.match(quoteLeadRow(req, { sourcePage: '/quote/' }).message, /hybrid: 8 ft direct to deck, 30 ft over the existing roof/)

  const q = {
    id: 'q1', number: 'Q-1001', token: 'a'.repeat(32), audience: 'public', source: 'builder', status: 'open', revision: 1, contractor_id: null, rep_id: null,
    name: 'Dana Lopez', email: 'dana@example.com', phone: null, company: null, ship_to: null, inputs: normalizeInputs(req.inputs), lines: [], subtotal_full: 2080, discount_pct: 10,
    discount_total: 208, total: 1872, shipping: 'free', shipping_total: 0, missing: [], handoff: null, tier_name: 'Live offer', invoice_url: null,
    priced_at: '2026-12-08T20:00:00Z', expires_at: '2026-12-11T20:00:00Z', created_at: '2026-12-08T20:00:00Z',
  }
  assert.match(quoteBuyerEmail(q).html, /quote Q-1001 for 38 ft RV \(304 sq ft\), hybrid: 8 ft direct to deck, 30 ft over the existing roof, White, 40 ft of seams/)
  // rep_id is null, so the staff email goes to the lead inbox without looking a rep up.
  assert.match((await quoteStaffEmail(q, 'New quote from the builder')).html, /hybrid: 8 ft direct to deck, 30 ft over the existing roof/)
})
