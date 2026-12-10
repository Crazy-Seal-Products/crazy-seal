// Crazy Patch when seams aren't given (2026-12-09), matching the old website, as the user decided. The builders ask
// a flat roof for its seams, optionally, and don't ask an RV (the old site sold RVs kits by length). With no seams,
// an RV or a flat roof up to 500 sq ft gets the Crazy Patch Crazy Seal's kits ship (1 gallon; 2 on a bare deck from
// 240 sq ft, the Direct-to-Deck kits' 30 ft size), and a bigger flat roof gets none, as the old site's custom kits
// did. Seams raise it at 70 ft a gallon. docs/pricing/engine-check.mjs checks the priced lines and the freight line.
import test from 'node:test'
import assert from 'node:assert/strict'

const { materialsFor, minPatchGallons, parseRoofInputs, DECK_TWO_GALLON_SQFT, FLAT_KIT_MAX_SQFT, MIN_PATCH_GALLONS } = await import('@/lib/pricing/engine')
const { DEFAULT_COVERAGE } = await import('@/lib/pricing/types')
const { defaultItems, defaultScope } = await import('@/lib/quotes/proposal')
const { buildCustomKit } = await import('@/lib/store/kit-builder')

const roof = (patch) => ({ application: 'commercial', installMethod: 'over-existing', sqft: 1000, rvLengthFt: null, seamsFt: 0, color: 'White', ...patch })
const rv = (rvLengthFt, installMethod, seamsFt = 0) => ({ application: 'rv', installMethod, sqft: null, rvLengthFt, seamsFt, color: 'White' })
const patch = (inputs) => materialsFor(inputs, DEFAULT_COVERAGE).patchGallons

test('the minimum: a kit’s 1 gallon (2 on a bare deck from 240 sq ft) for an RV or a flat roof up to 500 sq ft, none above', () => {
  assert.equal(MIN_PATCH_GALLONS, 1)
  assert.equal(DECK_TWO_GALLON_SQFT, 240)
  assert.equal(FLAT_KIT_MAX_SQFT, 500)
  assert.equal(minPatchGallons('commercial', 'over-existing', 500), 1)
  assert.equal(minPatchGallons('commercial', 'over-existing', 501), 0)
  assert.equal(minPatchGallons('residential', 'direct-to-deck', 239), 1)
  assert.equal(minPatchGallons('residential', 'direct-to-deck', 240), 2)
  assert.equal(minPatchGallons('residential', 'direct-to-deck', 500), 2)
  assert.equal(minPatchGallons('residential', 'direct-to-deck', 501), 0)
  // An RV's roof is never over 500 sq ft in practice (60 ft x 8 = 480), but it's an RV either way.
  assert.equal(minPatchGallons('rv', 'over-existing', 600), 1)
  assert.equal(minPatchGallons('rv', 'direct-to-deck', 600), 2)
  assert.equal(minPatchGallons('commercial', 'over-existing', 0), 0)
  assert.equal(minPatchGallons('rv', 'direct-to-deck', 0), 0)
})

test('no seams: an RV or a kit-sized flat roof still gets Crazy Patch; a bigger flat roof none, as on the old site', () => {
  assert.equal(patch(roof({ sqft: 400 })), 1)
  assert.equal(patch(roof({ sqft: 1000 })), 0)
  assert.equal(patch(roof({ sqft: 20_000 })), 0)
  assert.equal(patch(roof({ installMethod: 'direct-to-deck', sqft: 200 })), 1)
  assert.equal(patch(roof({ installMethod: 'direct-to-deck', sqft: 450 })), 2)
  assert.equal(patch(roof({ installMethod: 'direct-to-deck', sqft: 600 })), 0)
  assert.equal(patch(rv(32, 'over-existing')), 1)
  assert.equal(patch(roof({ sqft: 0 })), 0)
  // What the builders send: seams left out entirely.
  const parsed = parseRoofInputs({ application: 'residential', installMethod: 'over-existing', color: 'Tan', sqft: '400' })
  assert.equal(parsed.seamsFt, 0)
  assert.equal(patch(parsed), 1)
})

test('RVs match Crazy Seal’s kits: 1 gallon over the old roof; on a bare deck 1 up to 29 ft and 2 from 30 ft', () => {
  for (let len = 5; len <= 60; len++) {
    assert.equal(patch(rv(len, 'over-existing')), 1, `${len} ft over existing`)
    assert.equal(patch(rv(len, 'direct-to-deck')), len >= 30 ? 2 : 1, `${len} ft direct to deck`)
  }
})

test('seams size Crazy Patch at 70 ft a gallon, above the kit amount where there is one', () => {
  // A flat roof over 500 sq ft: the seams alone, as the old site's custom kits (it rounded to the nearest gallon; this rounds up).
  assert.equal(patch(roof({ seamsFt: 70 })), 1)
  assert.equal(patch(roof({ seamsFt: 71 })), 2)
  assert.equal(patch(roof({ seamsFt: 400 })), 6)
  // On a deck of 300 sq ft the kit amount is 2: seams up to 140 ft don't add to it.
  assert.equal(patch(roof({ installMethod: 'direct-to-deck', sqft: 300, seamsFt: 140 })), 2)
  assert.equal(patch(roof({ installMethod: 'direct-to-deck', sqft: 300, seamsFt: 141 })), 3)
})

test('a contractor proposal with no seams: no seam line or seam wording, penetrations still covered', () => {
  const none = roof({ sqft: 2400 })
  const scope = defaultScope(none)
  assert.doesNotMatch(scope, /seams and flashing/)
  assert.match(scope, /seal every penetration and fastener/)
  const items = defaultItems(none)
  assert.equal(items.length, 3)
  assert.deepEqual(
    items.map((i) => [i.component, i.description, i.quantity, i.unit]),
    [
      ['prep', 'Power wash, clean and prep the roof', 2400, 'sq ft'],
      ['repairs', 'Seal penetrations and fasteners', 1, 'lot'],
      ['coating', 'Apply the Crazy Seal membrane', 2400, 'sq ft'],
    ],
  )
  // With seams a rep typed, the proposal still names them.
  const some = roof({ sqft: 2400, seamsFt: 120 })
  assert.match(defaultScope(some), /reinforce 120 ft of seams and flashing/)
  assert.deepEqual(defaultItems(some)[1].quantity, 120)
})

// ─── The old store kit builder's custom kit (shown only when the public builder is off) ───

const variant = (id, size, color, price) => ({
  id,
  title: color ? `${size} / ${color}` : size,
  price,
  image: null,
  availableForSale: true,
  selectedOptions: [{ name: 'Container Size', value: size }, ...(color ? [{ name: 'Color', value: color }] : [])],
  descriptionHtml: null,
})
const product = (handle, variants) => ({ handle, title: handle, featuredImage: null, options: [], variants })
const catalog = {
  'crazy-seal': product('crazy-seal', ['White', 'Tan'].flatMap((c) => ['5 Gallon', '3 Gallon', '1 Gallon'].map((s) => variant(`s-${s}-${c}`, s, c, 100)))),
  'crazy-patch': product('crazy-patch', ['White', 'Tan'].map((c) => variant(`p-${c}`, '1 Gallon', c, 225))),
  'crazy-caulk': product('crazy-caulk', ['White', 'Tan'].map((c) => variant(`c-${c}`, '1 Tube', c, 25))),
  'crazy-clean': product('crazy-clean', [variant('k', '1 Gallon', null, 30)]),
}

test('old kit builder (live while the public builder is off): unchanged, seams size Crazy Patch as on the old site', () => {
  // This page keeps its behaviour from before: a gallon per 70 ft of seams (rounded up), in the roof's colour,
  // and none when the seams are left blank, as the old website's calculator did. It has no minimum.
  const seamed = buildCustomKit(catalog, { sqft: 2000, seams: 400, color: 'Tan' })
  assert.equal(seamed.patchGallons, 6)
  const line = seamed.lines.find((l) => l.product.handle === 'crazy-patch')
  assert.equal(line.variant.id, 'p-Tan')
  assert.equal(line.detail, 'Covers 400 linear ft of seams')
  assert.deepEqual(seamed.missing, [])
  const blank = buildCustomKit(catalog, { sqft: 2000, seams: 0, color: 'White' })
  assert.equal(blank.patchGallons, 0)
  assert.equal(blank.lines.some((l) => l.product.handle === 'crazy-patch'), false)
})

// ─── The contractor Systems page: Crazy Tape for deck systems, with no seams typed ───

test('Systems page: a deck system’s Crazy Tape comes from its size, within a roll of the Direct-to-Deck kits', async () => {
  const { deckTapeRolls } = await import('@/lib/contractor/systems')
  const rvDeck = (len) => deckTapeRolls({ application: 'rv', installMethod: 'direct-to-deck', rvLengthFt: len, sqft: null })
  // The kits' tape at the top of each size (docs/pricing/seam-prediction.md section 1): 2, 4, 5, 7, 9, 10 rolls.
  const kits = [[9, 2], [19, 4], [29, 5], [38, 7], [45, 9], [56, 10]]
  for (const [len, kit] of kits) assert.ok(Math.abs(rvDeck(len) - kit) <= 1, `${len} ft: ${rvDeck(len)} rolls against the kit's ${kit}`)
  assert.equal(rvDeck(30), 6)
  assert.equal(deckTapeRolls({ application: 'residential', installMethod: 'direct-to-deck', rvLengthFt: null, sqft: 600 }), 11)
  // Over an existing roof there's no deck to tape.
  assert.equal(deckTapeRolls({ application: 'rv', installMethod: 'over-existing', rvLengthFt: 30, sqft: null }), 0)
})
