// Checks the quote engine (src/lib/pricing/engine.ts) against the 2027 price
// list, worked by hand. Pure: no database, no Shopify. Run with Node 22.18+
// (it loads the TypeScript directly):
//
//   node --no-warnings docs/pricing/engine-check.mjs
//
// The catalog below is a stand-in for the live one, with the live handles and
// the size/colour options the engine reads (Container Size "5 Gallon",
// "1 Tube", tape's "25 FT Roll", the tote's colours only).

import { registerHooks } from 'node:module'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const SRC = new URL('../../src/', import.meta.url)
registerHooks({
  resolve(specifier, context, next) {
    const spec = specifier.startsWith('@/') ? new URL(specifier.slice(2), SRC).href : specifier
    try {
      return next(spec, context)
    } catch (err) {
      if (/^(\.|\/|file:)/.test(spec) && !/\.[cm]?[jt]s$/.test(spec)) return next(`${spec}.ts`, context)
      throw err
    }
  },
})

const engine = await import('../../src/lib/pricing/engine.ts')
const { priceQuote, buildPriceMap, withoutCosts, splitContainers, splitTotes, materialsFor, priceBasisFor, pickDiscount, shippingFor, missingInfo, decideHandoff, offerExpiresAt, jobDiscountFor, nextJobDiscount, parseRoofInputs, roofSummary, hybridSplit } = engine
const { DEFAULT_COVERAGE, discountLabel } = await import('../../src/lib/pricing/types.ts')
const { JOB_DISCOUNTS_2027, normalizeJobDiscounts, clientPriceList } = await import('../../src/lib/pricing/price-list-2027.ts')
const { PRICE_LIST_2027, normalizePriceList } = await import('../../src/lib/pricing/costs-2027.ts')
const { FREE_SHIPPING_OVER } = await import('../../src/lib/shipping.ts')
const { formatCountdown } = await import('../../src/lib/quotes/types.ts')

const opt = (name, size, color) => [{ name, value: size }, ...(color ? [{ name: 'Color', value: color }] : [])]
const v = (id, size, color, price, sizeOption = 'Container Size') => ({
  id,
  title: [size, color].filter(Boolean).join(' / '),
  price,
  image: null,
  availableForSale: true,
  selectedOptions: size ? opt(sizeOption, size, color) : [{ name: 'Color', value: color }],
  descriptionHtml: null,
})
const product = (handle, title, variants, options) => ({ handle, title, featuredImage: null, options, variants })
const SIZE_COLOR = [{ name: 'Container Size', values: [] }, { name: 'Color', values: ['White', 'Gray', 'Tan'] }]
const catalog = {
  'crazy-seal': product('crazy-seal', 'Crazy Seal', [v('s5w', '5 Gallon', 'White', 1125), v('s3w', '3 Gallon', 'White', 675), v('s1w', '1 Gallon', 'White', 225), v('s5g', '5 Gallon', 'Gray', 1125)], SIZE_COLOR),
  // Gray and Tan gallons as on the live store (crazyseal.com/store/crazy-patch, 2026-12-09: all three in stock).
  'crazy-patch': product('crazy-patch', 'Crazy Patch', [v('p1w', '1 Gallon', 'White', 225), v('pqw', '1 Quart', 'White', 75), v('p1g', '1 Gallon', 'Gray', 225), v('p1t', '1 Gallon', 'Tan', 225)], SIZE_COLOR),
  'crazy-caulk': product('crazy-caulk', 'Crazy Caulk', [v('c1w', '1 Tube', 'White', 25)], SIZE_COLOR),
  'crazy-clean': product('crazy-clean', 'Crazy Clean', [v('k1', '1 Gallon', 'Clear', 45)], [{ name: 'Container Size', values: [] }, { name: 'Color', values: ['Clear'] }]),
  'crazy-tape': product('crazy-tape', 'Crazy Tape', [v('t1', '25 FT Roll', 'White', 88, 'Quantity')], [{ name: 'Quantity', values: [] }, { name: 'Color', values: ['White'] }]),
  'crazy-seal-tote': product('crazy-seal-tote', 'Crazy Seal Tote', [v('tw', null, 'White', 43312.5), v('tg', null, 'Gray', 43312.5)], [{ name: 'Color', values: ['White', 'Gray', 'Tan'] }]),
}
const list = PRICE_LIST_2027
const prices = buildPriceMap(catalog, [], list)
const settings = {
  free_shipping_under: 3500,
  free_shipping_over: 750,
  capture_phone_at: 1000,
  capture_address_at: 3500,
  coverage: DEFAULT_COVERAGE,
  offer_discount_pct: 10,
  job_discounts: JOB_DISCOUNTS_2027,
}
const roof = (patch) => ({ application: 'commercial', installMethod: 'over-existing', sqft: 1000, rvLengthFt: null, seamsFt: 0, color: 'White', ...patch })
const quote = (inputs, extra = {}) => priceQuote({ inputs, catalog, prices, priceList: list, settings, tiers: [], audience: 'public', buyer: { phone: '555-555-5555', shipTo: { street: '1 A St', city: 'Dallas', state: 'TX', zip: '75001' } }, ...extra })
const line = (r, id) => r.lines.find((l) => l.variant_id === id)
const qty = (r) => Object.fromEntries(r.lines.map((l) => [l.variant_id, l.quantity]))

test('the 2027 sheet is the built-in price list', () => {
  assert.deepEqual(list.retail, { seal: 225, patch: 225, caulk: 25, clean: null, tape: null })
  assert.deepEqual(list.bands, [
    { minSqft: 1500, maxSqft: 5000, perGallon: 145 },
    { minSqft: 5001, maxSqft: 10000, perGallon: 135 },
    { minSqft: 10001, maxSqft: null, perGallon: 120 },
  ])
  assert.deepEqual(list.tote, { gallons: 275, perGallon: 100 })
  assert.deepEqual(list.project, { caulk: 12, clean: 30, tape: 48 })
  assert.deepEqual(list.costs, { seal: 60, patch: 60, caulk: 6, clean: 15, tape: 28, tote: 50 })
  assert.deepEqual(JOB_DISCOUNTS_2027, [{ minOrders: 26, pct: 20 }, { minOrders: 51, pct: 30 }])
  assert.equal(FREE_SHIPPING_OVER, 750)
  // Before 036 (no columns) and for a partial row, the 2027 sheet fills in.
  assert.deepEqual(normalizePriceList(undefined), list)
  assert.deepEqual(normalizePriceList({ retail: { seal: 230 } }).retail, { ...list.retail, seal: 230 })
  assert.deepEqual(normalizeJobDiscounts(undefined), JOB_DISCOUNTS_2027)
  assert.deepEqual(normalizeJobDiscounts([]), [])
  assert.equal('costs' in clientPriceList(list), false)
})

test('variants: sizes, sheet costs, price-book overrides', () => {
  assert.deepEqual(prices.s5w, { product: 'seal', units: 5, cost: 300, fixedFull: null })
  assert.deepEqual(prices.tw, { product: 'tote', units: 275, cost: 13750, fixedFull: null })
  assert.deepEqual(prices.t1, { product: 'tape', units: 1, cost: 28, fixedFull: null })
  assert.equal(prices.pqw, undefined) // a quart isn't a size quotes use
  const book = [
    { variant_id: 's3w', material_cost: 170, markup: null, active: true },
    { variant_id: 's1w', material_cost: null, markup: 3, active: true },
    { variant_id: 's5g', material_cost: null, markup: null, active: false },
  ]
  const p = buildPriceMap(catalog, book, list)
  assert.equal(p.s3w.cost, 170)
  assert.equal(p.s3w.fixedFull, null)
  assert.equal(p.s1w.fixedFull, 180) // $60 sheet cost x 3
  assert.equal(p.s5g, undefined) // off: never quoted
  assert.equal(withoutCosts(p).s3w.cost, null)
})

test('containers: 5 / 3 / 1 gallon pails, and 275-gallon totes', () => {
  const sizes = [5, 3, 1].map((size) => ({ size, variant: size }))
  const split = (n) => splitContainers(n, sizes).map((x) => `${x.size}x${x.count}`).join(' ')
  assert.equal(split(9), '5x1 3x1 1x1')
  assert.equal(split(20), '5x4')
  assert.equal(split(7), '5x1 1x2')
  assert.deepEqual(splitTotes(274, 275), { totes: 0, pailGallons: 274 })
  assert.deepEqual(splitTotes(275, 275), { totes: 1, pailGallons: 0 })
  assert.deepEqual(splitTotes(600, 275), { totes: 2, pailGallons: 50 })
})

test('materials from coverage', () => {
  assert.deepEqual(materialsFor(roof({ seamsFt: 100 }), DEFAULT_COVERAGE), { sqft: 1000, sealGallons: 20, patchGallons: 2, caulkTubes: 3, cleanGallons: 1 })
  assert.equal(materialsFor(roof({ installMethod: 'direct-to-deck' }), DEFAULT_COVERAGE).sealGallons, 28)
  assert.equal(materialsFor(roof({ application: 'rv', sqft: null, rvLengthFt: 30 }), DEFAULT_COVERAGE).sealGallons, 6)
  // No seams (an RV isn't asked; a flat roof's are optional): an RV or a flat roof up to 500 sq ft still gets its
  // kit's gallon; a bigger flat roof gets none, as the old website's custom kits (the user's decision, 2026-12-09).
  assert.equal(materialsFor(roof({ seamsFt: 0 }), DEFAULT_COVERAGE).patchGallons, 0)
  assert.equal(materialsFor(roof({ sqft: 500, seamsFt: 0 }), DEFAULT_COVERAGE).patchGallons, 1)
  assert.equal(materialsFor(roof({ application: 'rv', sqft: null, rvLengthFt: 32, seamsFt: 0 }), DEFAULT_COVERAGE).patchGallons, 1)
  assert.equal(materialsFor(roof({ seamsFt: 70 }), DEFAULT_COVERAGE).patchGallons, 1)
  assert.equal(materialsFor(roof({ seamsFt: 71 }), DEFAULT_COVERAGE).patchGallons, 2)
  assert.equal(quote(roof({ seamsFt: 0 })).lines.some((l) => l.product_handle === 'crazy-patch'), false)
  const small = quote(roof({ sqft: 400, seamsFt: 0 }))
  assert.equal(line(small, 'p1w').quantity, 1)
  assert.equal(line(small, 'p1w').detail, 'For flashing and penetrations')
  assert.equal(line(quote(roof({ application: 'rv', sqft: null, rvLengthFt: 32 })), 'p1w').detail, 'For flashing, caps and penetrations')
  assert.equal(line(quote(roof({ seamsFt: 100 })), 'p1w').detail, '2 gallons for 100 ft of seams')
  // Seams the kit amount already covers don't claim to set it.
  assert.equal(line(quote(roof({ installMethod: 'direct-to-deck', sqft: 300, seamsFt: 40 })), 'p1w').quantity, 2)
  assert.equal(line(quote(roof({ installMethod: 'direct-to-deck', sqft: 300, seamsFt: 40 })), 'p1w').detail, 'For flashing, penetrations and 40 ft of seams')
  // In the roof's colour: Gray and Tan quotes get their own Crazy Patch, not a handoff for a missing one.
  for (const [color, id] of [['Gray', 'p1g'], ['Tan', 'p1t']]) {
    const r = quote(roof({ sqft: 400, color }))
    assert.equal(line(r, id).quantity, 1, color)
    assert.equal(r.unavailable.some((u) => /Patch/.test(u)), false, color)
  }
})

test('freight: the kit amount of Crazy Patch never moves the line; a roof with no seams ships as before', () => {
  const ship = (sqft, installMethod = 'over-existing', extra = {}) => quote(roof({ sqft, installMethod }), extra).shipping
  // The kit amount applies only up to 500 sq ft, which stays under $3,500 at full retail less the live offer.
  for (const sqft of [500]) for (const im of ['over-existing', 'direct-to-deck']) assert.equal(ship(sqft, im), 'free')
  assert.ok(quote(roof({ sqft: 500, installMethod: 'direct-to-deck' })).total < 3500)
  // Where a quote with no seams goes to freight: at the 10% live offer (public, or a contractor with no better
  // discount) from 801 sq ft over an existing roof and 601 direct to deck; at 20% off from 901 and 676; at 30% off
  // from 1,001 and 751, with 1,500 to 1,600 sq ft over an existing roof back under the line (the project price
  // starts at 1,500).
  const c26 = { audience: 'contractor', orderCount: 30 }
  const c51 = { audience: 'contractor', orderCount: 55 }
  const rows = [
    [{}, 800, 600],
    [{ audience: 'contractor', orderCount: 0 }, 800, 600],
    [c26, 900, 675],
    [c51, 1000, 750],
  ]
  for (const [extra, over, deck] of rows) {
    assert.equal(ship(over, 'over-existing', extra), 'free')
    assert.equal(ship(over + 1, 'over-existing', extra), 'freight')
    assert.equal(ship(deck, 'direct-to-deck', extra), 'free')
    assert.equal(ship(deck + 1, 'direct-to-deck', extra), 'freight')
  }
  assert.equal(ship(1500, 'over-existing', c51), 'free')
  assert.equal(ship(1600, 'over-existing', c51), 'free')
  assert.equal(ship(1601, 'over-existing', c51), 'freight')
})

test('retail below 1,500 sq ft and for RVs; each project band at its boundaries', () => {
  const basis = (sqft, rv = false) => {
    const b = priceBasisFor(sqft, { rv, bands: list.bands })
    return b.kind === 'retail' ? 'retail' : b.band.perGallon
  }
  assert.equal(basis(1499), 'retail')
  assert.equal(basis(1500), 145)
  assert.equal(basis(5000), 145)
  assert.equal(basis(5001), 135)
  assert.equal(basis(10000), 135)
  assert.equal(basis(10001), 120)
  assert.equal(basis(250_000), 120)
  assert.equal(basis(2000, true), 'retail') // an RV roof is always retail

  // The same roof sizes through the whole engine: a 1 gallon pail of seal at each price.
  const unit = (sqft) => line(quote(roof({ sqft })), 's5w').unit_full / 5
  assert.equal(unit(1499), 225)
  assert.equal(unit(1500), 145)
  assert.equal(unit(5000), 145)
  assert.equal(unit(5001), 135)
  assert.equal(unit(10000), 135)
  assert.equal(unit(10001), 120)
})

test('caulk, clean and tape: project prices on project quotes; retail caulk $25, clean and tape at the project price', () => {
  const retail = quote(roof({ sqft: 1000 }))
  assert.equal(line(retail, 'c1w').unit_full, 25)
  assert.equal(line(retail, 'k1').unit_full, 30)
  const project = quote(roof({ sqft: 2000 }))
  assert.equal(line(project, 'c1w').unit_full, 12)
  assert.equal(line(project, 'k1').unit_full, 30)
  assert.equal(engine.listUnitPrice('tape', { kind: 'retail', band: null }, list), 48)
  assert.equal(engine.listUnitPrice('tape', { kind: 'project', band: list.bands[0] }, list), 48)
  assert.equal(engine.listUnitPrice('patch', { kind: 'project', band: list.bands[2] }, list), 120)
})

test('totes: whole 275-gallon totes once a job needs 275, pails at the band price for the rest', () => {
  // 13,700 sq ft x 2 coats at 100 = 274 gallons: no tote.
  const under = quote(roof({ sqft: 13_700 }))
  assert.equal(under.lines.some((l) => l.variant_id === 'tw'), false)
  assert.deepEqual(qty(under), { s5w: 54, s3w: 1, s1w: 1, c1w: 35, k1: 14 })
  // 13,800 sq ft: 276 gallons = one tote ($27,500) + 1 gallon at the band's $120.
  const one = quote(roof({ sqft: 13_800 }))
  assert.equal(line(one, 'tw').quantity, 1)
  assert.equal(line(one, 'tw').unit_full, 27_500)
  assert.equal(line(one, 's1w').quantity, 1)
  assert.equal(line(one, 's1w').unit_full, 120)
  // 27,500 sq ft: exactly 550 gallons = two totes, no pails.
  const exact = quote(roof({ sqft: 27_500 }))
  assert.equal(line(exact, 'tw').quantity, 2)
  assert.equal(exact.lines.some((l) => l.product_handle === 'crazy-seal'), false)
  // 30,000 sq ft: 600 gallons = 2 totes (550) + 50 gallons in 10 x 5 at $120.
  const two = quote(roof({ sqft: 30_000 }))
  assert.equal(line(two, 'tw').quantity, 2)
  assert.equal(line(two, 's5w').quantity, 10)
  assert.equal(line(two, 's5w').unit_full, 600)
  // Gray has a tote; Tan doesn't, so a Tan job stays in pails rather than fail.
  assert.equal(line(quote(roof({ sqft: 13_800, color: 'Gray' })), 'tg').quantity, 1)
  const tan = quote(roof({ sqft: 13_800, color: 'Tan' }))
  assert.equal(tan.lines.some((l) => l.product_handle === 'crazy-seal-tote'), false)
})

test('the live offer: 10% off the full price for everyone', () => {
  const r = quote(roof({ sqft: 1000 }))
  assert.equal(r.discount_kind, 'offer')
  assert.equal(r.tier_name, 'Live offer')
  assert.equal(r.discount_pct, 10)
  assert.equal(discountLabel(r.tier_name, r.discount_pct), 'Live offer 10%')
  assert.equal(line(r, 's5w').unit_price, 1012.5)
})

test('job discounts replace the 10% (never stack); best of offer, order count and assigned tier', () => {
  const contractor = (orderCount, extra = {}) => quote(roof({ sqft: 1000 }), { audience: 'contractor', orderCount, ...extra })
  assert.equal(contractor(25).discount_pct, 10)
  assert.equal(contractor(26).discount_pct, 20)
  assert.equal(contractor(26).tier_name, 'Contractor 26+ orders')
  assert.equal(contractor(50).discount_pct, 20)
  assert.equal(contractor(51).discount_pct, 30)
  assert.equal(discountLabel(contractor(51).tier_name, 30), 'Contractor 51+ orders 30%')
  // 20%, not 10% + 20%: one 5 gallon pail at $1,125 -> $900.
  assert.equal(line(contractor(26), 's5w').unit_price, 900)
  // The public never gets an order-count discount.
  assert.equal(quote(roof({ sqft: 1000 }), { orderCount: 99 }).discount_pct, 10)

  const tiers = [
    { id: 'mil', name: 'Military', audience: 'contractor', discount_pct: 20, min_subtotal: null, active: true, sort: 0 },
    { id: 'old', name: 'Old', audience: 'contractor', discount_pct: 40, min_subtotal: null, active: false, sort: 0 },
  ]
  const mil = contractor(3, { tiers, contractorTierId: 'mil' })
  assert.equal(mil.discount_pct, 20)
  assert.equal(mil.tier_id, 'mil')
  assert.equal(discountLabel(mil.tier_name, mil.discount_pct), 'Military 20%')
  assert.equal(contractor(60, { tiers, contractorTierId: 'mil' }).discount_pct, 30) // 51+ beats Military 20%
  assert.equal(contractor(30, { tiers, contractorTierId: 'mil' }).tier_name, 'Military') // a tie goes to the assigned tier
  assert.equal(contractor(3, { tiers, contractorTierId: 'old' }).discount_pct, 10) // an inactive tier doesn't count
  assert.equal(pickDiscount({ offerPct: 0, jobDiscounts: [], tiers: [], audience: 'public', subtotalFull: 100 }), null)
  assert.deepEqual(jobDiscountFor(51, JOB_DISCOUNTS_2027), { minOrders: 51, pct: 30 })
  assert.equal(jobDiscountFor(25, JOB_DISCOUNTS_2027), null)
  assert.deepEqual(nextJobDiscount(31, JOB_DISCOUNTS_2027), { minOrders: 51, pct: 30 })
  assert.equal(nextJobDiscount(51, JOB_DISCOUNTS_2027), null)
})

test('shipping: at checkout under $750, free from $750, freight from $3,500 (discounted total)', () => {
  assert.deepEqual(shippingFor(749.99, 3500, 750), { shipping: 'free', shipping_total: null })
  assert.deepEqual(shippingFor(750, 3500, 750), { shipping: 'free', shipping_total: 0 })
  assert.deepEqual(shippingFor(3499.99, 3500, 750), { shipping: 'free', shipping_total: 0 })
  assert.deepEqual(shippingFor(3500, 3500, 750), { shipping: 'freight', shipping_total: null })
  assert.deepEqual(shippingFor(3500, 3500, 750, 410), { shipping: 'freight', shipping_total: 410 })
  // Through the engine: on the total after the discount.
  const small = quote(roof({ application: 'rv', sqft: null, rvLengthFt: 12 })) // 96 sq ft
  assert.ok(small.total < 750)
  assert.equal(small.shipping_total, null)
})

test('expiry: the live offer holds offer_hours (72) from pricing', () => {
  const priced = Date.parse('2027-01-04T15:00:00Z')
  assert.equal(new Date(offerExpiresAt(priced, 72)).toISOString(), '2027-01-07T15:00:00.000Z')
  assert.equal(offerExpiresAt(priced, 72) - priced, 72 * 3_600_000)
  assert.equal(formatCountdown((2 * 24 + 14) * 3_600_000 + 3 * 60_000 + 59_000), '2d 14h 03m')
  assert.equal(formatCountdown(14 * 3_600_000 + 3 * 60_000 + 9_000), '14h 03m 09s')
  assert.equal(formatCountdown(-5), '0h 00m 00s')
})

test('missing details and handoff order', () => {
  const s = { capture_phone_at: 1000, capture_address_at: 3500 }
  assert.deepEqual(missingInfo(999, {}, s), [])
  assert.deepEqual(missingInfo(3500, { phone: '1' }, s), ['ship_to'])
  assert.equal(decideHandoff({ shipping: 'freight', audience: 'contractor', paymentTerms: 'terms', missing: ['phone'] }), 'freight')
  assert.equal(decideHandoff({ shipping: 'free', audience: 'contractor', paymentTerms: 'terms', missing: [] }), 'terms')
  assert.equal(decideHandoff({ shipping: 'free', audience: 'public', missing: [], unavailable: ['Crazy Patch (Tan)'] }), 'no_access')
  assert.equal(decideHandoff({ shipping: 'free', audience: 'public', missing: ['phone'] }), 'incomplete')
})

test('a staff price replaces every discount', () => {
  const r = quote(roof({ sqft: 5000 }), { audience: 'contractor', orderCount: 60, override: { discountPct: 15, freight: 250 } })
  assert.equal(r.tier_name, 'Staff price')
  assert.equal(r.discount_pct, 15)
  assert.equal(r.shipping, 'freight')
  assert.equal(r.total, Math.round((r.subtotal_full - r.discount_total + 250) * 100) / 100)
})

// ─── The three worked examples in the report ─────────────────────────────

test('example 1: a 38 ft RV (304 sq ft), 40 ft of seams, public: retail, live offer, free shipping', () => {
  const r = quote(roof({ application: 'rv', sqft: null, rvLengthFt: 38, seamsFt: 40 }))
  assert.equal(r.basis.kind, 'retail')
  // 8 gal seal (5 + 3) $1,800, 1 gal patch $225, 1 caulk $25, 1 clean $30 (project price: no retail)
  assert.deepEqual(qty(r), { s5w: 1, s3w: 1, p1w: 1, c1w: 1, k1: 1 })
  assert.equal(r.subtotal_full, 2080)
  assert.equal(r.discount_total, 208)
  assert.equal(r.total, 1872)
  assert.equal(r.shipping_total, 0)
  assert.equal(r.cost_total, 561) // 480 + 60 + 6 + 15
})

test('example 2: 4,000 sq ft public roof, 200 ft of seams: band $145, live offer 10%, freight', () => {
  const r = quote(roof({ sqft: 4000, seamsFt: 200 }))
  assert.equal(r.basis.band.perGallon, 145)
  // 80 gal seal = 16 x 5 at $725 = $11,600; 3 gal patch $435; 10 caulk $120; 4 clean $120
  assert.deepEqual(qty(r), { s5w: 16, p1w: 3, c1w: 10, k1: 4 })
  assert.equal(r.subtotal_full, 12275)
  assert.equal(r.discount_total, 1227.5)
  assert.equal(r.total, 11047.5)
  assert.equal(r.shipping, 'freight')
  assert.equal(r.handoff, 'freight')
  assert.equal(r.cost_total, 5100)
})

test('example 3: 12,000 sq ft direct-to-deck contractor roof, 55 orders: band $120, a tote, 30% off', () => {
  const r = quote(roof({ sqft: 12_000, installMethod: 'direct-to-deck', seamsFt: 300 }), { audience: 'contractor', orderCount: 55 })
  assert.equal(r.basis.band.perGallon, 120)
  // 320 gal seal = 1 tote (275) + 45 gal (9 x 5); 5 gal patch; 30 caulk; 12 clean
  assert.deepEqual(qty(r), { tw: 1, s5w: 9, p1w: 5, c1w: 30, k1: 12 })
  assert.equal(r.subtotal_full, 34220) // 27,500 + 5,400 + 600 + 360 + 360
  assert.equal(r.tier_name, 'Contractor 51+ orders')
  assert.equal(r.discount_pct, 30)
  assert.equal(r.total, 23954)
  assert.equal(r.cost_total, 17110) // 13,750 + 2,700 + 300 + 180 + 180
  assert.equal(r.shipping, 'freight')
})

// ─── Hybrid installs (2026-12-08): part direct to deck, part over the existing roof ─────

const rvHybrid = (len, deck, patch = {}) => ({ application: 'rv', installMethod: 'hybrid', sqft: null, rvLengthFt: len, deckLengthFt: deck, seamsFt: 0, color: 'White', ...patch })
const flatHybrid = (sqft, deck, patch = {}) => roof({ installMethod: 'hybrid', sqft, deckSqft: deck, ...patch })
const sealOf = (inputs) => materialsFor(inputs, DEFAULT_COVERAGE).sealGallons

test('hybrid: the builder\'s answers, and what counts as a direct-to-deck part', () => {
  const rv = (deck, len = 38) => parseRoofInputs({ application: 'rv', installMethod: 'hybrid', color: 'White', rvLengthFt: len, deckLengthFt: deck, seamsFt: '' })
  assert.deepEqual(rv(8), { application: 'rv', installMethod: 'hybrid', color: 'White', sqft: null, rvLengthFt: 38, deckLengthFt: 8, seamsFt: 0, roofType: null })
  assert.equal(rv('8.4').deckLengthFt, 8, 'whole feet, like the RV\'s length')
  assert.equal(rv(37).deckLengthFt, 37)
  // None of it, or all of it, is one of the other two methods: the message says which.
  for (const none of ['', null, 0, '0', '0.4']) assert.match(rv(none).error, /^Enter how many feet of the RV go direct to deck\. If none of it does, choose “An existing roof”\.$/)
  for (const all of [38, 37.6, 40]) assert.equal(rv(all).error, 'The direct-to-deck part must be shorter than the whole RV (38 ft). If all of it goes direct to deck, choose “Bare wood decking”.')
  // The RV's own length is checked first.
  assert.equal(rv(8, 70).error, 'Enter the RV’s length in feet (5 to 60).')

  const flat = (deck, sqft = 2400) => parseRoofInputs({ application: 'commercial', installMethod: 'hybrid', color: 'White', sqft, deckSqft: deck, seamsFt: '120' })
  assert.deepEqual(flat('400'), { application: 'commercial', installMethod: 'hybrid', color: 'White', sqft: 2400, rvLengthFt: null, deckSqft: 400, seamsFt: 120, roofType: null })
  assert.equal(flat('1,000').deckSqft, 1000)
  assert.match(flat('').error, /^Enter how many square feet go direct to deck\./)
  assert.equal(flat(2400).error, 'The direct-to-deck part must be smaller than the whole roof (2,400 sq ft). If all of it goes direct to deck, choose “Bare wood decking”.')
  assert.equal(flat(2399).deckSqft, 2399)

  // The other methods never carry a direct-to-deck part, so their saved answers are as before.
  const over = parseRoofInputs({ application: 'rv', installMethod: 'over-existing', color: 'White', rvLengthFt: 38, deckLengthFt: 8, seamsFt: 40 })
  assert.deepEqual(over, { application: 'rv', installMethod: 'over-existing', color: 'White', sqft: null, rvLengthFt: 38, seamsFt: 40, roofType: null })
  assert.equal('deckSqft' in parseRoofInputs({ application: 'commercial', installMethod: 'direct-to-deck', color: 'White', sqft: 1000, deckSqft: 10 }), false)
})

test('hybrid: each part at its own rate, rounded up on its own, per coat', () => {
  // 38 ft RV, 8 ft direct to deck: 64 sq ft / 75 = 0.85 -> 1, and 240 sq ft / 100 = 2.4 -> 3: 4 a coat, x 2 = 8.
  assert.deepEqual(hybridSplit(rvHybrid(38, 8)), { deckSqft: 64, overSqft: 240, deckFt: 8, overFt: 30 })
  assert.deepEqual(materialsFor(rvHybrid(38, 8, { seamsFt: 40 }), DEFAULT_COVERAGE), { sqft: 304, sealGallons: 8, patchGallons: 1, caulkTubes: 1, cleanGallons: 1 })
  // 37 ft of 38 direct to deck: 296 / 75 = 3.95 -> 4, and 8 / 100 -> 1: 5 a coat = 10, the same as all of it direct to deck.
  assert.equal(sealOf(rvHybrid(38, 37)), 10)
  // 2,400 sq ft, 400 direct to deck: 400 / 75 = 5.33 -> 6, and 2,000 / 100 = 20: 26 a coat = 52 (all over: 48; all deck: 64).
  assert.equal(sealOf(flatHybrid(2400, 400)), 52)
  assert.equal(sealOf(roof({ sqft: 2400 })), 48)
  assert.equal(sealOf(roof({ sqft: 2400, installMethod: 'direct-to-deck' })), 64)
  // Each part rounds up before they're added: 240 / 75 = 3.2 -> 4, and 80 / 100 = 0.8 -> 1, so 5 a coat = 10
  // (adding first, 3.2 + 0.8 = 4 a coat, would give 8). A part that's a whole number of gallons stays there.
  assert.equal(sealOf(rvHybrid(40, 30)), 10)
  assert.equal(sealOf(flatHybrid(1150, 150)), 2 * (2 + 10))
  // A part of 0 or of the whole (only from an odd saved row) is just the other method.
  assert.equal(sealOf(rvHybrid(38, 0)), sealOf(roof({ application: 'rv', sqft: null, rvLengthFt: 38 })))
  assert.equal(sealOf(rvHybrid(38, 38)), sealOf(roof({ application: 'rv', sqft: null, rvLengthFt: 38, installMethod: 'direct-to-deck' })))
  // A saved part bigger than the roof is kept within it.
  assert.deepEqual(hybridSplit(rvHybrid(38, 50)), { deckSqft: 304, overSqft: 0, deckFt: 38, overFt: 0 })
  assert.deepEqual(hybridSplit(flatHybrid(1000, null)), { deckSqft: 0, overSqft: 1000, deckFt: null, overFt: null })
  // Caulk and cleaner are for the whole roof, whatever the method; Crazy Patch here comes from the seams (a big flat roof).
  const m = materialsFor(flatHybrid(4000, 1000, { seamsFt: 200 }), DEFAULT_COVERAGE)
  assert.deepEqual([m.patchGallons, m.caulkTubes, m.cleanGallons], [3, 10, 4])
})

test('hybrid: never less Crazy Seal than all over the existing roof, at most a gallon a coat more than all direct to deck', () => {
  const coverages = [DEFAULT_COVERAGE, { ...DEFAULT_COVERAGE, coats: 3, sealSqftPerGallonPerCoat: { 'over-existing': 110, 'direct-to-deck': 66.5 } }]
  for (const coverage of coverages) {
    for (let len = 5; len <= 60; len++) {
      const over = materialsFor(roof({ application: 'rv', sqft: null, rvLengthFt: len }), coverage).sealGallons
      const deck = materialsFor(roof({ application: 'rv', sqft: null, rvLengthFt: len, installMethod: 'direct-to-deck' }), coverage).sealGallons
      for (let part = 1; part < len; part++) {
        const h = materialsFor(rvHybrid(len, part), coverage).sealGallons
        assert.ok(h >= over && h <= deck + coverage.coats, `${len} ft RV, ${part} ft deck: ${over} <= ${h} <= ${deck} + ${coverage.coats}`)
      }
    }
    for (const sqft of [10, 99, 1000, 2400, 13_799, 50_000]) {
      const over = materialsFor(roof({ sqft }), coverage).sealGallons
      const deck = materialsFor(roof({ sqft, installMethod: 'direct-to-deck' }), coverage).sealGallons
      for (const part of [1, Math.floor(sqft / 3), Math.floor(sqft / 2), sqft - 1]) {
        const h = materialsFor(flatHybrid(sqft, part), coverage).sealGallons
        assert.ok(h >= over && h <= deck + coverage.coats, `${sqft} sq ft, ${part} deck: ${over} <= ${h} <= ${deck} + ${coverage.coats}`)
      }
    }
  }
  // Where it goes over: a 30 ft RV with 29 ft direct to deck is 232 / 75 = 3.09 -> 4, and 8 / 100 -> 1: 10 gallons.
  // All of it direct to deck is 240 / 75 = 3.2 -> 4 a coat: 8 gallons.
  assert.equal(sealOf(rvHybrid(30, 29)), 10)
  assert.equal(sealOf(roof({ application: 'rv', sqft: null, rvLengthFt: 30, installMethod: 'direct-to-deck' })), 8)
})

test('hybrid: the summary and the sealant line say how it splits', () => {
  assert.equal(roofSummary(rvHybrid(38, 8)), '38 ft RV (304 sq ft), hybrid: 8 ft direct to deck, 30 ft over the existing roof, White')
  assert.equal(roofSummary(flatHybrid(2400, 400, { seamsFt: 120 })), '2,400 sq ft, hybrid: 400 sq ft direct to deck, 2,000 sq ft over the existing roof, White, 120 ft of seams')
  // The other methods read as before.
  assert.equal(roofSummary(roof({ application: 'rv', sqft: null, rvLengthFt: 38, seamsFt: 40 })), '38 ft RV (304 sq ft), over existing roof, White, 40 ft of seams')
  assert.equal(roofSummary(roof({ installMethod: 'direct-to-deck' })), '1,000 sq ft, direct to deck, White')
  const r = quote(rvHybrid(38, 8))
  assert.equal(line(r, 's5w').detail, '8 gallons: 2 coats, 64 sq ft of deck at 75 sq ft per gallon and 240 sq ft of existing roof at 100')
  assert.equal(line(quote(roof({ sqft: 1000 })), 's5w').detail, '20 gallons: 2 coats at 100 sq ft per gallon', 'unchanged for the other methods')
})

test('example 4: the meeting\'s 38 ft RV hybrid, 8 ft direct to deck (no seams: an RV isn\'t asked), public', () => {
  // 64 sq ft / 75 = 0.85 -> 1, and 240 sq ft / 100 = 2.4 -> 3: 4 gallons a coat x 2 coats = 8 gallons, the same
  // as all over the existing roof (3.04 -> 4).
  // All direct to deck would be 304 / 75 = 4.05 -> 5 x 2 = 10 gallons.
  // Crazy Patch: the RV kit's gallon (the 64 sq ft deck part is under a Direct-to-Deck kit's 2-gallon 240 sq ft).
  const r = quote(rvHybrid(38, 8))
  assert.equal(r.basis.kind, 'retail')
  assert.deepEqual(qty(r), { s5w: 1, s3w: 1, p1w: 1, c1w: 1, k1: 1 })
  assert.equal(line(r, 'p1w').detail, 'For flashing, caps and penetrations')
  assert.equal(r.subtotal_full, 2080)
  assert.equal(r.total, 1872)
  assert.equal(r.cost_total, 561)
  // The same RV all over the existing roof: the same kit and price.
  assert.deepEqual(qty(quote(roof({ application: 'rv', sqft: null, rvLengthFt: 38 }))), qty(r))
  // All direct to deck: 10 gallons (2 x 5) of seal, and the Direct-to-Deck kit's 2 gallons of Crazy Patch.
  assert.deepEqual(qty(quote(roof({ application: 'rv', sqft: null, rvLengthFt: 38, installMethod: 'direct-to-deck' }))), { s5w: 2, p1w: 2, c1w: 1, k1: 1 })
})

test('hybrid: Crazy Patch with no seams counts the direct-to-deck part as a Direct-to-Deck kit of its own size', () => {
  const patch = (inputs) => materialsFor(inputs, DEFAULT_COVERAGE).patchGallons
  // An RV: the kit's gallon, 2 once the deck part alone is 240 sq ft (30 ft), as the Direct-to-Deck kits ship.
  assert.equal(patch(rvHybrid(38, 29)), 1)
  assert.equal(patch(rvHybrid(38, 30)), 2)
  assert.equal(patch(rvHybrid(60, 30)), 2)
  // A flat roof up to 500 sq ft: the same, by the deck part's square feet.
  assert.equal(patch(flatHybrid(500, 239)), 1)
  assert.equal(patch(flatHybrid(500, 240)), 2)
  // A bigger flat roof gets none without seams, whatever its deck part, as for the other methods (the old website).
  assert.equal(patch(flatHybrid(501, 400)), 0)
  assert.equal(patch(flatHybrid(2400, 400)), 0)
  // Seams raise it once they need more (a flat roof's are optional): 120 ft = 2 gallons, 300 ft = 5.
  assert.equal(patch(flatHybrid(2400, 400, { seamsFt: 120 })), 2)
  assert.equal(patch(flatHybrid(400, 300, { seamsFt: 300 })), 5)
  assert.equal(patch(flatHybrid(400, 300, { seamsFt: 40 })), 2)
  // A part of 0 or of the whole (only from an odd saved row) floors like the other method.
  assert.equal(patch(rvHybrid(38, 0)), patch(roof({ application: 'rv', sqft: null, rvLengthFt: 38 })))
  assert.equal(patch(rvHybrid(38, 38)), patch(roof({ application: 'rv', sqft: null, rvLengthFt: 38, installMethod: 'direct-to-deck' })))
  // The minimum alone, as the admin's quote page asks it.
  assert.equal(engine.minPatchGallons('rv', 'hybrid', 304, 240), 2)
  assert.equal(engine.minPatchGallons('rv', 'hybrid', 304), 1)
  assert.equal(engine.minPatchGallons('commercial', 'hybrid', 600, 400), 0)
})

test('example 5: 12,000 sq ft contractor hybrid, 3,000 direct to deck, 55 orders: band $120, 260 gallons in pails, 30% off', () => {
  // 3,000 / 75 = 40, and 9,000 / 100 = 90: 130 a coat x 2 = 260 gallons: under a tote (275), so 52 x 5 gallon pails.
  const r = quote(flatHybrid(12_000, 3000, { seamsFt: 300 }), { audience: 'contractor', orderCount: 55 })
  assert.equal(r.basis.band.perGallon, 120)
  assert.deepEqual(qty(r), { s5w: 52, p1w: 5, c1w: 30, k1: 12 })
  assert.equal(r.subtotal_full, 32520) // 31,200 + 600 + 360 + 360
  assert.equal(r.discount_pct, 30)
  assert.equal(r.total, 22764)
})
