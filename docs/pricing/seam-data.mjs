// Pulls what docs/pricing/seam-prediction.md's data check needs from the database, READ-ONLY, and writes it
// without personal data: no names, emails, phones, addresses or IPs. Only .select() is ever called.
//
//   NEXT_PUBLIC_SUPABASE_URL=… SUPABASE_SECRET_KEY=… node docs/pricing/seam-data.mjs /tmp/seams-data.json
//   node docs/pricing/seam-analysis.mjs /tmp/seams-data.json
//
// The keys are the ones in .env.local; the database is production, so nothing here may write. Don't commit
// the output: it's a snapshot, and the analysis prints everything the report quotes.
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'

const require = createRequire(import.meta.url)
const { createClient } = require('@supabase/supabase-js')

const out = process.argv[2]
const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.SUPABASE_SECRET_KEY
if (!out || !url || !key) {
  console.error('Usage: NEXT_PUBLIC_SUPABASE_URL=… SUPABASE_SECRET_KEY=… node docs/pricing/seam-data.mjs <output.json>')
  process.exit(2)
}
const db = createClient(url, key, { auth: { persistSession: false } })

/** Every row of a select, 1,000 at a time. */
async function all(table, cols, filter = (q) => q) {
  const rows = []
  for (let from = 0; ; from += 1000) {
    // Ordered by id so the pages don't overlap or skip rows.
    const { data, error } = await filter(db.from(table).select(cols)).order('id').range(from, from + 999)
    if (error) throw new Error(`${table}: ${error.message}`)
    rows.push(...data)
    if (data.length < 1000) return rows
  }
}

async function count(table) {
  const { count: n, error } = await db.from(table).select('id', { count: 'exact', head: true })
  return error ? `unreadable (${error.message})` : n
}

// The old website's INSTANT QUOTE form (Gravity Forms form 10): only the roof answers, nothing personal.
const KEEP = [
  'What best describes your application type?',
  'How will the kit be applied?',
  'How long is your RV?',
  'Choose Number of Layers.',
  'Project Square Footage',
  'Approximate Linear Footage of Seams',
  // What the old calculator worked out for a custom kit (flat roofs over 500 sq ft), and its price.
  'Gallons of Crazy Seal',
  'Gallons of Crazy Patch',
  'Tubes of Caulk',
  'Gallons of Crazy Clean',
  'Price Estimate for Your Custom Kit',
]
const instantQuote = (await all('legacy_gf_entries', 'submitted_at, entry_data', (q) => q.eq('gf_form_id', 10))).map((e) => ({
  submitted_at: e.submitted_at,
  answers: Object.fromEntries(KEEP.filter((k) => e.entry_data?.[k] != null && e.entry_data[k] !== '').map((k) => [k, e.entry_data[k]])),
}))

// Leads: the RV fields and whether year, make or model were ever filled in.
const leads = (await all('leads', 'created_at, project_type, rv_length, rv_year, rv_make, rv_model')).map((l) => ({
  created_at: l.created_at,
  project_type: l.project_type,
  rv_length: l.rv_length,
  has_year: !!l.rv_year,
  has_make: !!l.rv_make,
  has_model: !!l.rv_model,
}))

// Kits sold, from the local copy of Shopify orders (products and sizes only).
const lineItems = await all('shopify_order_line_items', 'order_id, product_handle, variant_title, quantity')
const kitSales = {}
for (const r of lineItems) {
  if (!/rv-roofing-kit|deck|crazy-tape|double-layer/.test(r.product_handle ?? '')) continue
  const k = `${r.product_handle} | ${(r.variant_title ?? '').split('/')[0].trim()}`
  kitSales[k] = (kitSales[k] ?? 0) + (r.quantity ?? 1)
}
// How each order was made (a rep's draft order or the web store), and its Crazy Seal, Crazy Patch and kits: no
// names or addresses. A note is read only to record whether it mentions seams; its text isn't kept.
const orderRows = await all('shopify_orders', 'id, source_name, note')
const orderSource = new Map(orderRows.map((o) => [o.id, o.source_name]))
const seamNote = new Map(orderRows.map((o) => [o.id, /\bseams?\b/i.test(o.note ?? '')]))
const hasNote = new Map(orderRows.map((o) => [o.id, Boolean(o.note?.trim())]))
const gal = (r) => {
  const v = String(r.variant_title ?? '')
  const each = Number(v.match(/(\d+)\s*Gallon/i)?.[1]) || (/quart/i.test(v) ? 0.25 : r.product_handle === 'crazy-seal-tote' ? 275 : 0)
  return each * (r.quantity ?? 0)
}
const orderMix = {}
for (const r of lineItems) {
  const o = (orderMix[r.order_id] ??= { source: orderSource.get(r.order_id) ?? null, note: hasNote.get(r.order_id) ?? false, seamNote: seamNote.get(r.order_id) ?? false, seal: 0, patch: 0, kit: false })
  if (r.product_handle === 'crazy-seal' || r.product_handle === 'crazy-seal-tote') o.seal += gal(r)
  if (r.product_handle === 'crazy-patch') o.patch += gal(r)
  if (/kit/.test(r.product_handle ?? '')) o.kit = true
}
const first = await db.from('shopify_orders').select('shopify_created_at').order('shopify_created_at', { ascending: true }).limit(1)
const last = await db.from('shopify_orders').select('shopify_created_at').order('shopify_created_at', { ascending: false }).limit(1)

const snapshot = {
  pulled_at: new Date().toISOString(),
  counts: {
    quotes: await count('quotes'),
    contractor_quotes: await count('contractor_quotes'),
    contractor_projects: await count('contractor_projects'),
    roof_assets: await count('roof_assets'),
    shopify_orders: await count('shopify_orders'),
  },
  shopify_orders_from: first.data?.[0]?.shopify_created_at ?? null,
  shopify_orders_to: last.data?.[0]?.shopify_created_at ?? null,
  kitSales,
  orders: Object.values(orderMix),
  leads,
  instantQuote,
}
writeFileSync(out, JSON.stringify(snapshot))
console.log(`Wrote ${out}: ${leads.length} leads, ${instantQuote.length} instant quotes, ${lineItems.length} order lines.`)
