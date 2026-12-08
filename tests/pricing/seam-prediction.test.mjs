// The seam prediction prototype (src/lib/pricing/seam-prediction.ts; the research is in
// docs/pricing/seam-prediction.md). It is pure, so these tests only call it: Lee's rule from the
// meeting, Crazy Seal's own Direct-to-Deck RV kits as a cross-check, hybrids, wide bodies, flat
// roofs by type, and the cases where it must say "ask" instead of guessing.
import test from 'node:test'
import assert from 'node:assert/strict'

const { predictSeams, rvDeckSeamCount, classifyRoofType, aOrAn, FLAT_ROOF_RULES } = await import('@/lib/pricing/seam-prediction')
const { parseRoofInputs, materialsFor, RV_ROOF_WIDTH_FT } = await import('@/lib/pricing/engine')
const { DEFAULT_COVERAGE } = await import('@/lib/pricing/types')
const { TAPE_ROLL_FT } = await import('@/lib/pricing/price-list-2027')

const rv = (rvLengthFt, installMethod = 'direct-to-deck', extra = {}) => predictSeams({ application: 'rv', installMethod, rvLengthFt, ...extra })
const flat = (sqft, roofType, installMethod = 'over-existing', extra = {}) => predictSeams({ application: 'commercial', installMethod, sqft, roofType, ...extra })
const patchGallons = (ft) => Math.ceil(ft / DEFAULT_COVERAGE.patchFtPerGallon)

test('Lee’s rule: a 40 ft roof has 10 seams and a 36 ft roof one fewer, each the roof’s width', () => {
  const forty = rv(40)
  assert.equal(forty.count, 10)
  assert.equal(forty.seamLengthFt, RV_ROOF_WIDTH_FT)
  assert.equal(forty.linearFt, 80)
  assert.equal(forty.rule, 'rv-deck')
  assert.equal(forty.confidence, 'medium')
  assert.equal(forty.suggestion, 'prefill')
  assert.match(forty.explanation, /^A 40 ft RV stripped to the deck usually has about 10 seams/)
  const thirtySix = rv(36)
  assert.equal(thirtySix.count, 9)
  assert.equal(thirtySix.linearFt, 72)
})

test('length ÷ 4 is rounded down, never below the two caps', () => {
  assert.deepEqual([38, 39, 40, 41, 43, 44].map(rvDeckSeamCount), [9, 9, 10, 10, 10, 11])
  assert.equal(rvDeckSeamCount(5), 2)
  assert.equal(rvDeckSeamCount(8), 2)
  assert.equal(rvDeckSeamCount(60), 15)
})

test('the Direct-to-Deck RV kits: seams plus the outline come within one roll of their Crazy Tape; patch agrees at the top of each size', () => {
  // crazyseal.com/store/direct-to-deck-rv-roofing-kit, 2026-12-08: the top of each size, and what it ships.
  // "Over 45 ft" is 375 to 450 sq ft, so its top is 450 / 8 ≈ 56 ft.
  const kits = [
    { top: 9, patch: 1, tapeRolls: 2 },
    { top: 19, patch: 1, tapeRolls: 4 },
    { top: 29, patch: 1, tapeRolls: 5 },
    { top: 38, patch: 2, tapeRolls: 7 },
    { top: 45, patch: 2, tapeRolls: 9 },
    { top: 56, patch: 2, tapeRolls: 10 },
  ]
  for (const kit of kits) {
    const p = rv(kit.top)
    assert.equal(patchGallons(p.linearFt), kit.patch, `${kit.top} ft: patch gallons`)
    const rolls = Math.ceil((p.linearFt + p.edgeFt) / TAPE_ROLL_FT)
    assert.ok(Math.abs(rolls - kit.tapeRolls) <= 1, `${kit.top} ft: ${rolls} rolls of tape vs the kit's ${kit.tapeRolls}`)
  }
  // Below the top of a size the kit ships more: a 30 to 35 ft RV comes to 1 gallon, and its kit (30 to 38 ft) ships 2.
  assert.equal(patchGallons(rv(30).linearFt), 1)
  assert.equal(patchGallons(rv(35).linearFt), 1)
  assert.equal(patchGallons(rv(36).linearFt), 2)
})

test('over an existing roof, an RV has just its two caps: 16 ft, the one gallon the over-existing RV kits ship', () => {
  for (const len of [12, 25, 37, 50]) {
    const p = rv(len, 'over-existing')
    assert.equal(p.count, 2)
    assert.equal(p.linearFt, 16)
    assert.equal(patchGallons(p.linearFt), 1)
    assert.equal(p.rule, 'rv-caps')
    assert.equal(p.confidence, 'high')
    assert.equal(p.suggestion, 'hide')
    assert.equal(p.edgeFt, null)
  }
  // Even without a length: the caps don't depend on it.
  assert.equal(rv(null, 'over-existing').linearFt, 16)
})

test('a wide body makes each seam 8.5 ft; not asking widens the range, not the count', () => {
  const wide = rv(40, 'direct-to-deck', { wideBody: true })
  assert.equal(wide.count, 10)
  assert.equal(wide.seamLengthFt, 8.5)
  assert.equal(wide.linearFt, 85)
  const standard = rv(40, 'direct-to-deck', { wideBody: false })
  const unknown = rv(40)
  assert.equal(standard.linearFt, 80)
  assert.equal(unknown.linearFt, 80)
  assert.ok(unknown.range.high > standard.range.high, 'unknown width reaches the wide-body high end')
  assert.ok(unknown.range.high >= 11 * 8.5)
  assert.equal(rv(40, 'over-existing', { wideBody: true }).linearFt, 17)
})

test('the range brackets the estimate: down to 8 ft panels or 2 fewer seams, up to 1 more', () => {
  for (const len of [5, 9, 12, 20, 33, 40, 47, 60]) {
    for (const wideBody of [true, false, null]) {
      for (const method of ['direct-to-deck', 'over-existing']) {
        const p = rv(len, method, { wideBody })
        assert.ok(p.range.low <= p.linearFt && p.linearFt <= p.range.high, `${len} ft ${method} wideBody=${wideBody}`)
        assert.ok(Number.isInteger(p.linearFt) && Number.isInteger(p.range.low) && Number.isInteger(p.range.high))
      }
    }
  }
  const p = rv(40)
  // 8 ft wide panels: floor(40 / 8) = 5 seams at 7.5 ft.
  assert.equal(p.range.low, Math.floor(5 * 7.5))
  assert.ok(p.assumptions.some((a) => /8 ft wide panels, or panels up to 24.5 ft long/.test(a)))
  // Short RVs: 2 fewer seams is already below the 8 ft panel count.
  assert.equal(rv(12).range.low, Math.floor(2 * 7.5))
  assert.equal(p.range.high, Math.ceil(11 * 8.5))
})

test('hybrid RVs: the bare part’s joints, the line to the old roof and the far cap, never more than full', () => {
  // The meeting's example: a 38 ft roof with 8 ft of it direct to deck.
  const p = rv(38, 'hybrid', { directToDeckFt: 8 })
  assert.equal(p.count, 4)
  assert.equal(p.linearFt, 32)
  assert.equal(p.rule, 'rv-hybrid')
  assert.equal(p.suggestion, 'prefill')
  assert.equal(p.edgeFt, 2 * 8 + 8)
  assert.ok(p.range.low <= p.linearFt && p.linearFt <= p.range.high)
  // More stripped, never fewer seams; never more than the whole roof direct to deck, never fewer than caps + 1.
  let last = 0
  for (let d = 1; d < 38; d++) {
    const h = rv(38, 'hybrid', { directToDeckFt: d })
    assert.ok(h.count >= last, `${d} ft: ${h.count} >= ${last}`)
    assert.ok(h.count <= rv(38).count && h.count >= 3)
    assert.ok(h.range.low <= h.linearFt && h.linearFt <= h.range.high, `${d} ft range`)
    last = h.count
  }
  // The whole roof stripped is just direct to deck.
  assert.deepEqual(rv(38, 'hybrid', { directToDeckFt: 38 }), rv(38))
  assert.deepEqual(rv(38, 'hybrid', { directToDeckFt: 50 }), rv(38))
})

test('a hybrid with no stripped length asks, with a range from caps only to the whole roof', () => {
  for (const d of [null, undefined, 0, -4, Number.NaN]) {
    const p = rv(38, 'hybrid', { directToDeckFt: d })
    assert.equal(p.count, null)
    assert.equal(p.linearFt, null)
    assert.equal(p.confidence, 'none')
    assert.equal(p.suggestion, 'ask')
    assert.equal(p.range.low, 15)
    assert.ok(p.range.high >= rv(38).range.high - 1)
  }
})

test('RV roofs with no plywood deck, and suspiciously short RVs, drop to low confidence and ask', () => {
  for (const roofType of ['Aluminum', 'Fiberglass', 'one-piece composite', 'Azdel']) {
    const p = rv(34, 'direct-to-deck', { roofType })
    assert.equal(p.confidence, 'low', roofType)
    assert.equal(p.suggestion, 'ask')
    assert.equal(p.count, 8, 'still gives the 4 ft rule’s number as a hint')
  }
  for (const roofType of ['TPO', 'EPDM', 'Rubber', 'Vinyl', null]) assert.equal(rv(34, 'direct-to-deck', { roofType }).confidence, 'medium', String(roofType))
  // 25 of 242 real leads say their RV is 8 ft long: probably its width.
  const short = rv(8)
  assert.equal(short.confidence, 'low')
  assert.ok(short.assumptions.some((a) => /length, not the width/.test(a)))
  assert.equal(rv(8, 'hybrid', { directToDeckFt: 4 }).confidence, 'low')
})

test('an RV with no usable length asks instead of guessing', () => {
  for (const len of [null, undefined, 0, 4, 61, Number.NaN, Number.POSITIVE_INFINITY]) {
    const p = rv(len)
    assert.equal(p.linearFt, null, String(len))
    assert.equal(p.suggestion, 'ask')
    assert.equal(p.rule, 'unknown')
  }
})

test('flat roofs over the existing roof: seams per square foot by type', () => {
  const modBit = flat(10_000, 'Modified bitumen')
  assert.equal(modBit.linearFt, 3650)
  assert.equal(modBit.count, null)
  assert.equal(modBit.seamLengthFt, null)
  assert.equal(modBit.confidence, 'low', 'until Mike and Amber say which laps get patched')
  assert.equal(modBit.suggestion, 'ask')
  assert.equal(modBit.edgeFt, 400)
  assert.match(modBit.explanation, /^A 10,000 sq ft modified bitumen roof has about 3,650 ft of seams/)
  // Until Mike and Amber confirm which laps get patched, no roof covering is filled in (a bare wood deck is a deck, not a covering).
  for (const k of Object.keys(FLAT_ROOF_RULES).filter((k) => k !== 'wood-deck')) assert.notEqual(flat(10_000, FLAT_ROOF_RULES[k].label).suggestion, 'prefill', k)
  assert.equal(flat(5_000, 'R-panel').linearFt, 1750)
  const tpo = flat(10_000, 'TPO')
  assert.equal(tpo.linearFt, 1200)
  assert.equal(tpo.confidence, 'low', 'roll width varies 5 to 12 ft')
  assert.equal(tpo.suggestion, 'ask')
  assert.equal(flat(10_000, 'EPDM').linearFt, 700)
  for (const roofType of ['Spray foam', 'Standing seam metal', 'Built-up (gravel)']) {
    const p = flat(10_000, roofType)
    assert.equal(p.linearFt, 0, roofType)
    assert.match(p.explanation, /^A [a-z -]+ roof usually has no field seams to patch: (its|it’s) /)
    assert.equal(p.suggestion, 'ask', '0 ft must never be filled in: the engine would drop Crazy Patch')
    assert.ok(p.assumptions.some((a) => /must not take Crazy Patch off the quote/.test(a)))
  }
  for (const [sqft, roofType] of [[1_000, 'Modified bitumen'], [12_345, 'TPO'], [800, 'Corrugated metal'], [20_000, 'Metal']]) {
    const p = flat(sqft, roofType)
    assert.ok(p.range.low <= p.linearFt && p.linearFt <= p.range.high, roofType)
  }
})

test('flat roofs we can’t estimate say so and ask', () => {
  for (const roofType of [null, '', 'Flat / low slope', 'Commercial roof', 'Other', 'Shingle']) {
    const p = flat(10_000, roofType)
    assert.equal(p.linearFt, null, String(roofType))
    assert.equal(p.confidence, 'none')
    assert.equal(p.suggestion, 'ask')
    assert.match(p.explanation, /roof type/)
  }
  const concrete = flat(10_000, 'Concrete')
  assert.equal(concrete.linearFt, null)
  assert.match(concrete.explanation, /can’t estimate seams on a concrete roof/)
  assert.deepEqual(concrete.range, { low: 100, high: 2000 })
  assert.equal(flat(null, 'TPO').linearFt, null)
  assert.equal(flat(0, 'TPO').suggestion, 'ask')
})

test('flat roofs direct to deck: 4 by 8 sheets, 3/8 ft per sq ft less half the outline', () => {
  const home = predictSeams({ application: 'residential', installMethod: 'direct-to-deck', sqft: 1_600 })
  assert.equal(home.linearFt, 600 - 80)
  assert.equal(home.confidence, 'low', 'an assumed deck is a hint: older homes can have plank decks')
  assert.equal(home.suggestion, 'ask')
  assert.match(home.explanation, /^If the deck is 4 by 8 ft wood sheets, a 1,600 sq ft deck has about 520 ft of seams/)
  assert.match(predictSeams({ application: 'residential', installMethod: 'direct-to-deck', sqft: 1_600, deck: 'Plywood' }).explanation, /^A 1,600 sq ft wood deck has about 520 ft/)
  assert.equal(predictSeams({ application: 'residential', installMethod: 'direct-to-deck', sqft: 1_600, deck: 'Plywood' }).suggestion, 'prefill')
  assert.equal(home.edgeFt, 160)
  const shop = flat(1_600, null, 'direct-to-deck')
  assert.equal(shop.linearFt, 520)
  assert.equal(shop.confidence, 'low', 'commercial decks are often steel or concrete')
  assert.equal(flat(1_600, null, 'direct-to-deck', { deck: 'Wood' }).confidence, 'medium')
  for (const deck of ['Concrete', 'Steel', 'Gypsum']) {
    const p = flat(1_600, null, 'direct-to-deck', { deck })
    assert.equal(p.linearFt, null, deck)
    assert.equal(p.suggestion, 'ask')
  }
})

test('flat hybrids: the kept roof’s laps, the bare part’s joints, and the line between them', () => {
  const p = flat(2_000, 'Modified bitumen', 'hybrid', { directToDeckSqft: 400, deck: 'Wood' })
  // 1,600 x 0.365 = 584; 400 sq ft of 4 x 8 sheets: 150 - 40 = 110; a 400 sq ft patch's outline: 80.
  assert.equal(p.linearFt, 584 + 110 + 80)
  assert.equal(p.rule, 'flat-hybrid')
  assert.equal(p.confidence, 'low')
  assert.ok(p.range.low <= p.linearFt && p.linearFt <= p.range.high)
  assert.equal(flat(2_000, 'TPO', 'hybrid', { directToDeckSqft: 400 }).confidence, 'low')
  assert.equal(flat(2_000, null, 'hybrid', { directToDeckSqft: 400 }).linearFt, null)
  assert.equal(flat(2_000, 'Modified bitumen', 'hybrid').linearFt, null)
  assert.deepEqual(flat(2_000, 'Modified bitumen', 'hybrid', { directToDeckSqft: 2_000 }), flat(2_000, 'Modified bitumen', 'direct-to-deck'))
})

test('roof type text is read the way the portal and the RV pages write it', () => {
  const cases = {
    'Modified bitumen': 'modified-bitumen', 'mod bit': 'modified-bitumen', 'SBS torch-down': 'modified-bitumen',
    TPO: 'tpo-pvc', PVC: 'tpo-pvc', Vinyl: 'tpo-pvc', 'single-ply': 'tpo-pvc',
    EPDM: 'epdm', Rubber: 'epdm',
    'R-panel': 'metal-r-panel', PBR: 'metal-r-panel', 'exposed fastener metal': 'metal-r-panel',
    'Standing seam metal': 'metal-standing-seam', 'Corrugated metal': 'metal-corrugated', Metal: 'metal', Aluminum: 'metal',
    'Built-up': 'built-up', BUR: 'built-up', 'Spray foam': 'foam', SPF: 'foam', Concrete: 'concrete', Plywood: 'wood-deck', OSB: 'wood-deck',
    'Flat / low slope': null, 'Commercial roof': null, 'RV roof': null, Shingle: null, Other: null, '': null,
  }
  for (const [text, kind] of Object.entries(cases)) assert.equal(classifyRoofType(text), kind, text)
  assert.equal(classifyRoofType(null), null)
  // Words that only look like a type don't match.
  assert.equal(classifyRoofType('Start date tbd'), null)
  assert.equal(classifyRoofType('Apple orchard barn'), null)
  assert.equal(classifyRoofType('App'), null)
  for (const steep of ['Wood shake', 'Concrete tile', 'Clay tile', 'Slate', 'Asphalt shingle']) assert.equal(classifyRoofType(steep), null, steep)
  for (const rule of Object.values(FLAT_ROOF_RULES)) {
    assert.ok(rule.low <= rule.high)
    if (rule.ftPerSqft != null) assert.ok(rule.low <= rule.ftPerSqft && rule.ftPerSqft <= rule.high, rule.label)
  }
})

test('it takes the engine’s own parsed inputs, changes nothing, and its feet size the engine’s patch', () => {
  const parsed = parseRoofInputs({ application: 'rv', installMethod: 'direct-to-deck', rvLengthFt: '38', seamsFt: '', color: 'White' })
  assert.ok(!('error' in parsed))
  const frozen = Object.freeze({ ...parsed })
  const p = predictSeams(frozen)
  assert.equal(p.linearFt, 72)
  assert.deepEqual(predictSeams(frozen), p, 'same inputs, same answer')
  const m = materialsFor({ ...parsed, seamsFt: p.linearFt }, DEFAULT_COVERAGE)
  assert.equal(m.patchGallons, 2)
  const flatParsed = parseRoofInputs({ application: 'commercial', installMethod: 'over-existing', sqft: '10,000', seamsFt: '', color: 'Gray', roofType: 'Modified bitumen' })
  assert.equal(predictSeams(flatParsed).linearFt, 3650)
})

test('flat roofs direct to deck read the roof type when the deck isn’t given', () => {
  for (const roofType of ['Concrete', 'Metal', 'R-panel', 'Standing seam metal']) {
    const p = flat(1_600, roofType, 'direct-to-deck')
    assert.equal(p.linearFt, null, roofType)
    assert.equal(p.suggestion, 'ask')
  }
  assert.equal(flat(1_600, 'Plywood', 'direct-to-deck').confidence, 'medium')
  // The deck, when given, wins over the roof type.
  assert.equal(flat(1_600, 'Metal', 'direct-to-deck', { deck: 'Wood' }).linearFt, 520)
  // A deck about one sheet in size has no joints: 0 ft, so ask.
  const tiny = predictSeams({ application: 'residential', installMethod: 'direct-to-deck', sqft: 20 })
  assert.equal(tiny.linearFt, 0)
  assert.equal(tiny.suggestion, 'ask')
  assert.match(tiny.explanation, /^A 20 sq ft deck is about one 4 by 8 ft sheet/)
})

test('a bare wood roof type over the existing roof uses the same outline correction as direct to deck', () => {
  const p = flat(1_600, 'Plywood')
  assert.equal(p.linearFt, 520)
  assert.ok(p.range.low <= p.linearFt && p.linearFt <= p.range.high)
})

test('an install method it doesn’t know is never guessed at', () => {
  for (const installMethod of ['partial', 'Hybrid', '', undefined, 'direct to deck']) {
    for (const application of ['rv', 'commercial']) {
      const p = predictSeams({ application, installMethod, rvLengthFt: 38, sqft: 2_000, roofType: 'TPO' })
      assert.equal(p.rule, 'unknown', `${application} ${installMethod}`)
      assert.equal(p.linearFt, null)
      assert.equal(p.suggestion, 'ask')
    }
  }
})

test('the explanations read right: a or an, fractions kept, no instructions to staff', () => {
  assert.deepEqual([1, 8, 10, 11, 18, 38, 80, 89, 110, 800, 1_100, 8_000, 11_000, 18_500, 80_000, 100_000].map(aOrAn), ['a', 'an', 'a', 'an', 'an', 'a', 'an', 'an', 'a', 'an', 'a', 'an', 'an', 'an', 'an', 'a'])
  assert.match(rv(8).explanation, /^An 8 ft RV/)
  assert.match(rv(18).explanation, /^An 18 ft RV/)
  assert.match(rv(38, 'hybrid', { directToDeckFt: 8 }).explanation, /of a 38 ft RV/)
  assert.match(rv(11, 'hybrid', { directToDeckFt: 4 }).explanation, /of an 11 ft RV/)
  assert.match(flat(8_000, 'Modified bitumen').explanation, /^An 8,000 sq ft/)
  assert.match(flat(11_000, 'TPO').explanation, /^An 11,000 sq ft/)
  assert.match(rv(38, 'hybrid', { directToDeckFt: 6.5 }).explanation, /^With 6\.5 ft of a 38 ft RV/)
  // A short RV's hybrid is capped at the whole roof's count, and says so instead of listing three parts.
  const capped = rv(9, 'hybrid', { directToDeckFt: 6 })
  assert.equal(capped.count, 2)
  assert.match(capped.explanation, /as many as the whole roof stripped to the deck/)
  assert.ok(capped.assumptions.some((a) => /length, not the width/.test(a)))
  // Concrete given as the type is not "we need the roof type".
  assert.match(flat(2_000, 'Concrete', 'hybrid', { directToDeckSqft: 400 }).explanation, /can’t estimate seams on a concrete roof/)
  assert.match(flat(2_000, 'Spray foam', 'hybrid', { directToDeckSqft: 400 }).explanation, /no field seams on the 1,600 sq ft of spray foam that stays/)
  // Every explanation is one plain sentence that works for a customer too.
  const all = [
    rv(38), rv(38, 'over-existing'), rv(38, 'hybrid', { directToDeckFt: 8 }), rv(38, 'hybrid'), rv(null),
    flat(10_000, 'TPO'), flat(10_000, null), flat(10_000, 'Concrete'), flat(1_600, null, 'direct-to-deck', { deck: 'Steel' }),
    flat(2_000, 'TPO', 'hybrid'), flat(2_000, null, 'hybrid', { directToDeckSqft: 400 }), predictSeams({ application: 'rv', installMethod: 'x' }),
  ]
  for (const p of all) {
    assert.doesNotMatch(p.explanation, /\bAsk\b|\bask\b|Enter /, p.explanation)
    assert.doesNotMatch(p.explanation, /\b(a|A) (8|11|18)\b/, p.explanation)
    assert.doesNotMatch(p.explanation, /deck deck|we coat/, p.explanation)
    assert.match(p.explanation, /[.]$/)
  }
})

test('hybrid ranges reach down to 8 ft panels too, meeting the full job’s range as the stripped part grows', () => {
  const nearlyAll = rv(38, 'hybrid', { directToDeckFt: 37 })
  const all = rv(38, 'hybrid', { directToDeckFt: 38 })
  assert.equal(nearlyAll.range.low, all.range.low)
  assert.equal(all.range.low, Math.floor(4 * 7.5), 'floor(38 / 8) = 4 seams at 7.5 ft')
  for (let d = 1; d < 38; d++) {
    const h = rv(38, 'hybrid', { directToDeckFt: d })
    assert.ok(h.range.low <= h.linearFt && h.linearFt <= h.range.high, `${d} ft`)
  }
})

test('only roof types without a plywood deck lower an RV’s confidence; one-piece membranes are normal', () => {
  for (const roofType of ['One-piece TPO', 'one piece rubber', 'Molded EPDM']) assert.equal(rv(34, 'direct-to-deck', { roofType }).confidence, 'medium', roofType)
  for (const roofType of ['One-piece composite', 'Molded fiberglass']) assert.equal(rv(34, 'direct-to-deck', { roofType }).confidence, 'low', roofType)
})

test('an application it doesn’t know is not treated as a flat roof', () => {
  for (const application of ['transportation', 'Commercial', '', undefined]) {
    const p = predictSeams({ application, installMethod: 'over-existing', sqft: 2_000, roofType: 'TPO' })
    assert.equal(p.rule, 'unknown', String(application))
    assert.equal(p.linearFt, null)
    assert.equal(p.suggestion, 'ask')
  }
})

test('the flat-roof wording: an unrecognised type, one colon for metal, and a bare wood roof as a deck', () => {
  assert.match(flat(2_000, 'Shingle').explanation, /^We can’t estimate seams on this roof type\.$/)
  assert.match(flat(2_000, 'Other').explanation, /this roof type/)
  assert.match(flat(2_000, null).explanation, /without the roof type/)
  const metal = flat(5_000, 'Metal').explanation
  assert.equal(metal.split(':').length, 2, metal)
  const hybridWood = flat(2_000, 'Plywood', 'hybrid', { directToDeckSqft: 400 })
  assert.deepEqual(hybridWood, flat(2_000, 'Plywood', 'direct-to-deck'))
  assert.doesNotMatch(hybridWood.explanation, /deck roof/)
})

test('over an existing aluminum or metal RV roof, caps only is a hint, not a silent fill', () => {
  for (const roofType of ['Aluminum', 'Metal', 'steel']) {
    const p = rv(30, 'over-existing', { roofType })
    assert.equal(p.linearFt, 16, roofType)
    assert.equal(p.confidence, 'low')
    assert.equal(p.suggestion, 'ask')
    assert.match(p.explanation, /aluminum or metal roof has seams of its own/)
  }
  // Membranes and one-piece skins keep the caps-only rule.
  for (const roofType of ['TPO', 'EPDM', 'Rubber', 'Fiberglass', null]) {
    const p = rv(30, 'over-existing', { roofType })
    assert.equal(p.confidence, 'high', String(roofType))
    assert.equal(p.suggestion, 'hide')
  }
})

test('rubberized asphalt isn’t read as EPDM rubber', () => {
  assert.equal(classifyRoofType('Rubberized asphalt'), null)
  assert.equal(classifyRoofType('Rubber roof'), 'epdm')
})

test('the last review’s edge cases: plank decks, metal words, no RV roof type, and "if every one is patched"', () => {
  const planks = predictSeams({ application: 'residential', installMethod: 'direct-to-deck', sqft: 1_600, deck: 'Wood planks' })
  assert.equal(planks.linearFt, null, 'a known plank deck gets no sheet-based number')
  assert.equal(planks.suggestion, 'ask')
  assert.ok(planks.assumptions.some((a) => /joint at every board/.test(a)))
  for (const deck of ['OSB board', 'Plywood board']) assert.equal(predictSeams({ application: 'residential', installMethod: 'direct-to-deck', sqft: 1_600, deck }).confidence, 'medium', deck)
  assert.match(flat(2_000, 'Modified bitumen', 'hybrid', { directToDeckSqft: 400, deck: 'Wood' }).explanation, /of seams if every one is patched: /)
  for (const roofType of ['Galvanized', 'Steel']) {
    assert.equal(rv(30, 'over-existing', { roofType }).suggestion, 'ask', roofType)
    assert.equal(rv(30, 'direct-to-deck', { roofType }).confidence, 'low', roofType)
  }
  assert.ok(rv(30, 'over-existing').assumptions.some((a) => /No roof type was given, so this assumes a membrane roof/.test(a)))
  assert.ok(!rv(30, 'over-existing', { roofType: 'TPO' }).assumptions.some((a) => /No roof type was given|doesn’t name a membrane/.test(a)))
  for (const roofType of ['RV roof', 'Other', 'Fiberglass']) assert.ok(rv(30, 'over-existing', { roofType }).assumptions.some((a) => /doesn’t name a membrane/.test(a)), roofType)
  assert.match(flat(10_000, 'Modified bitumen').explanation, /about 3,650 ft of seams if every one is patched: /)
})
