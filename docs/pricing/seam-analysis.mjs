// The data check in docs/pricing/seam-prediction.md (section 3), from a snapshot written by
// docs/pricing/seam-data.mjs. Reads only that file; touches nothing else.
//
//   node docs/pricing/seam-analysis.mjs /tmp/seams-data.json
import { readFileSync } from 'node:fs'

const file = process.argv[2]
if (!file) {
  console.error('Usage: node docs/pricing/seam-analysis.mjs <snapshot.json from seam-data.mjs>')
  process.exit(2)
}
const snap = JSON.parse(readFileSync(file, 'utf8'))
const say = (...a) => console.log(a.join(' '))
const num = (v) => Number(String(v ?? '').replace(/,/g, ''))
const pct = (a, b) => `${((100 * a) / b).toFixed(0)}%`
const q = (arr, t) => {
  const s = [...arr].sort((a, b) => a - b)
  const i = (s.length - 1) * t
  const lo = Math.floor(i)
  const hi = Math.ceil(i)
  return s[lo] + (s[hi] - s[lo]) * (i - lo)
}
const tally = (arr) => Object.entries(arr.reduce((t, x) => ({ ...t, [x]: (t[x] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1])

say(`Snapshot pulled ${snap.pulled_at}.`)
say('Rows:', JSON.stringify(snap.counts))

// ─── Leads ───────────────────────────────────────────────────────────────
const leads = snap.leads
say(`\nLeads: ${leads.length}. With an RV length: ${leads.filter((l) => l.rv_length).length}. With year, make or model: ${leads.filter((l) => l.has_year || l.has_make || l.has_model).length}.`)
const lengths = leads.filter((l) => l.rv_length).map((l) => num(String(l.rv_length).replace(/[^\d.]/g, ''))).filter((n) => n > 0)
say(`RV lengths under 10 ft: ${lengths.filter((n) => n < 10).length} (exactly 8: ${lengths.filter((n) => n === 8).length}).`)
const ok = lengths.filter((n) => n >= 10)
say(`The other ${ok.length}: median ${q(ok, 0.5)}, middle half ${q(ok, 0.25)}-${q(ok, 0.75)}, middle 80% ${q(ok, 0.1)}-${q(ok, 0.9)}, longest ${Math.max(...ok)}.`)
const lee = (n) => Math.max(2, Math.floor(n / 4))
const gal = (c) => Math.ceil((8 * c) / 70)
say(`Lee's rule: median ${lee(q(ok, 0.5))} seams; middle 80% ${lee(q(ok, 0.1))} to ${lee(q(ok, 0.9))}.`)
say(`Not a multiple of 4 (rounding matters): ${ok.filter((n) => n % 4 !== 0).length} of ${ok.length}.`)
const moves = ok.filter((n) => {
  const c = lee(n)
  return gal(Math.max(2, c - 2)) !== gal(c) || gal(c + 1) !== gal(c)
}).length
say(`Patch gallons move by one within 2 fewer to 1 more seams: ${moves} of ${ok.length} (${pct(moves, ok.length)}).`)
const kitPatch = (n) => (n <= 29 ? 1 : 2)
const gap = ok.filter((n) => gal(lee(n)) !== kitPatch(n))
say(`Rule's patch differs from its Direct-to-Deck kit's: ${gap.length} of ${ok.length} (${pct(gap.length, ok.length)}), lengths ${[...new Set(gap)].sort((a, b) => a - b).join(', ')}.`)

// ─── The old website's INSTANT QUOTE form ─────────────────────────────────
const iq = snap.instantQuote
const app = (e) => e.answers['What best describes your application type?']
const rvs = iq.filter((e) => app(e) === 'RV')
const d2d = rvs.filter((e) => /wood/i.test(e.answers['How will the kit be applied?'] ?? ''))
const iqDates = iq.map((e) => e.submitted_at).filter(Boolean).sort()
say(`\nInstant quotes: ${iq.length}, ${iqDates[0]?.slice(0, 10)} to ${iqDates.at(-1)?.slice(0, 10)}. RV: ${rvs.length}, of which direct to wood decking ${d2d.length} (${pct(d2d.length, rvs.length)}).`)
const withSqft = iq.filter((e) => e.answers['Project Square Footage'])
say('Entries with square feet, by type:', JSON.stringify(tally(withSqft.map(app))))
const answered = withSqft.filter((e) => e.answers['Approximate Linear Footage of Seams'] != null)
say(`Answered seams: ${answered.length} of ${withSqft.length} (${pct(answered.length, withSqft.length)}).`)
say('Answered, by type:', JSON.stringify(tally(answered.map(app))))
const rows = answered.map((e) => ({ app: app(e), sqft: num(e.answers['Project Square Footage']), seams: num(e.answers['Approximate Linear Footage of Seams']), date: e.submitted_at.slice(0, 10) }))
const seen = new Set()
const dedup = rows.filter((x) => {
  const k = `${x.date}|${x.sqft}|${x.seams}`
  if (seen.has(k)) return false
  seen.add(k)
  return true
})
say(`After same-day exact repeats: ${dedup.length} (${rows.length - dedup.length} repeats).`)
const junk = dedup.filter((x) => !(x.sqft >= 10 && x.sqft <= 2_000_000) || !(x.seams >= 0) || x.seams > 50 * x.sqft)
say(`Impossible: ${junk.length}. Answered 0: ${dedup.filter((x) => x.seams === 0 && !junk.includes(x)).length}. Seams typed as the square feet: ${dedup.filter((x) => x.seams > 0 && x.seams === x.sqft).length}.`)
const at250 = dedup.filter((x) => x.seams === 250)
say(`Exactly 250 ft: ${at250.length} of ${dedup.length} (${pct(at250.length, dedup.length)}), roofs ${Math.min(...at250.map((x) => x.sqft))} to ${Math.max(...at250.map((x) => x.sqft))} sq ft. Multiples of 50: ${dedup.filter((x) => x.seams > 0 && x.seams % 50 === 0).length}.`)
const usable = dedup.filter((x) => !junk.includes(x) && x.seams > 0 && x.seams !== x.sqft)
say(`Usable: ${usable.length} (commercial ${usable.filter((x) => /Commercial/.test(x.app)).length}, residential ${usable.filter((x) => /Residential/.test(x.app)).length}).`)

function describe(name, xs) {
  const r = xs.map((x) => x.seams / x.sqft)
  say(`${name}: n=${xs.length}, ft per sq ft p10 ${q(r, 0.1).toFixed(3)}, p25 ${q(r, 0.25).toFixed(3)}, median ${q(r, 0.5).toFixed(3)}, p75 ${q(r, 0.75).toFixed(3)}, p90 ${q(r, 0.9).toFixed(3)}`)
  const X = xs.map((x) => Math.log(x.sqft))
  const Y = xs.map((x) => Math.log(x.seams))
  const mx = X.reduce((a, b) => a + b, 0) / X.length
  const my = Y.reduce((a, b) => a + b, 0) / Y.length
  let sxy = 0, sxx = 0, syy = 0
  for (let i = 0; i < X.length; i++) {
    sxy += (X[i] - mx) * (Y[i] - my)
    sxx += (X[i] - mx) ** 2
    syy += (Y[i] - my) ** 2
  }
  const rank = (a) => {
    const idx = a.map((v, i) => [v, i]).sort((m, n) => m[0] - n[0])
    const rk = Array(a.length)
    for (let i = 0; i < idx.length; ) {
      let j = i
      while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++
      for (let k = i; k <= j; k++) rk[idx[k][1]] = (i + j) / 2 + 1
      i = j + 1
    }
    return rk
  }
  const rx = rank(X), ry = rank(Y)
  const mrx = rx.reduce((a, b) => a + b, 0) / rx.length, mry = ry.reduce((a, b) => a + b, 0) / ry.length
  let a1 = 0, a2 = 0, a3 = 0
  for (let i = 0; i < rx.length; i++) {
    a1 += (rx[i] - mrx) * (ry[i] - mry)
    a2 += (rx[i] - mrx) ** 2
    a3 += (ry[i] - mry) ** 2
  }
  say(`  log-log slope ${(sxy / sxx).toFixed(2)}, r² ${((sxy * sxy) / (sxx * syy)).toFixed(2)}, rank correlation ${(a1 / Math.sqrt(a2 * a3)).toFixed(2)}`)
}
describe('All usable', usable)
describe('Commercial', usable.filter((x) => /Commercial/.test(x.app)))
describe('Residential', usable.filter((x) => /Residential/.test(x.app)))
const best = q(usable.map((x) => x.seams / x.sqft), 0.5)
const within = (k, lo, hi) => usable.filter((x) => x.seams >= k * x.sqft * lo && x.seams <= k * x.sqft * hi).length
say(`Best single rate ${best.toFixed(3)}: between 2/3 and 1.5 times the typed number for ${within(best, 2 / 3, 1.5)} of ${usable.length}, within 2x for ${within(best, 0.5, 2)}.`)
say(`"Always 250 ft": within 2x for ${usable.filter((x) => x.seams >= 125 && x.seams <= 500).length} of ${usable.length}.`)

// ─── Kits sold ───────────────────────────────────────────────────────────
say(`\nShopify order copy: ${snap.counts.shopify_orders} orders, ${snap.shopify_orders_from} to ${snap.shopify_orders_to}.`)
for (const [k, v] of Object.entries(snap.kitSales).sort((a, b) => a[0].localeCompare(b[0]))) say(`  ${String(v).padStart(5)}  ${k}`)

// ─── Was seams a pricing anchor before the new quote builder? ────────────
// The old website's calculator priced a custom kit (a flat roof over 500 sq ft) from its answers.
const custom = iq.filter((e) => e.answers['Price Estimate for Your Custom Kit'])
if (custom.length) {
  const n = (e, k) => num(e.answers[k])
  const withPatch = custom.filter((e) => e.answers['Gallons of Crazy Patch'] != null)
  const rule = (f) => withPatch.filter((e) => n(e, 'Gallons of Crazy Patch') === f(n(e, 'Approximate Linear Footage of Seams') / 70)).length
  say(`\nOld website custom kits: ${custom.length}; seams answered on ${custom.filter((e) => e.answers['Approximate Linear Footage of Seams'] != null).length}. Smallest roof ${Math.min(...custom.map((e) => n(e, 'Project Square Footage')))} sq ft.`)
  say(`  Crazy Patch gallons = round(seams / 70): ${rule(Math.round)} of ${withPatch.length} (ceil: ${rule(Math.ceil)}, floor: ${rule(Math.floor)}).`)
  const priced = custom.filter((e) => Math.abs(n(e, 'Gallons of Crazy Seal') * 225 + n(e, 'Gallons of Crazy Patch') * 225 + n(e, 'Tubes of Caulk') * 25 - n(e, 'Price Estimate for Your Custom Kit')) < 1)
  say(`  Price = Seal x $225 + Patch x $225 + Caulk x $25: ${priced.length} of ${custom.length}.`)
  const shares = custom.filter((e) => n(e, 'Gallons of Crazy Patch') > 0).map((e) => (n(e, 'Gallons of Crazy Patch') * 225) / n(e, 'Price Estimate for Your Custom Kit'))
  say(`  With Crazy Patch: ${shares.length}; its share of the price median ${pct(q(shares, 0.5), 1)}, 90th percentile ${pct(q(shares, 0.9), 1)}.`)
  const seamsOutside = iq.filter((e) => e.answers['Approximate Linear Footage of Seams'] != null && !e.answers['Price Estimate for Your Custom Kit']).length
  say(`  Seams answered outside a custom kit (RVs, kits up to 500 sq ft): ${seamsOutside}.`)
}
// Sales reps: Crazy Patch on their draft orders, against the job's Crazy Seal.
if (snap.orders) {
  const reps = snap.orders.filter((o) => o.source === 'shopify_draft_order')
  say(`\nOrders: ${snap.orders.length}; rep draft orders ${reps.length}.`)
  if ('seamNote' in snap.orders[0]) say(`  Orders with a note: ${snap.orders.filter((o) => o.note).length}; notes that mention seams: ${snap.orders.filter((o) => o.seamNote).length}.`)
  const loose = reps.filter((o) => !o.kit && o.seal > 0)
  say(`  Rep orders with loose Crazy Seal and no kit: ${loose.length}.`)
  for (const [lo, hi] of [[0, 10], [10, 1e9]]) {
    const b = loose.filter((o) => o.seal >= lo && o.seal < hi)
    const p = b.filter((o) => o.patch > 0).map((o) => o.patch)
    say(`  Reps' loose orders with ${lo}${hi === 1e9 ? '+' : `-${hi}`} gal of Crazy Seal: ${b.length}, ${p.length} with Crazy Patch` + (p.length ? ` (${Math.min(...p)} to ${Math.max(...p)} gal, median ${q(p, 0.5)})` : ''))
  }
}
