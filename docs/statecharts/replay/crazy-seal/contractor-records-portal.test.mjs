// Replays the ContractorRecords model's new paths (docs/statecharts/contractor-records, today.cfg,
// 2026-12-05) against Crazy Seal's real code on the uncommitted working tree of
// chore/nextjs-security-patch: getViewerState (which gives a Pro account its automatic company, or
// moves it to a real one), saveBrand (the brand studio), saveContractor (the admin's editor), the
// Shopify sync and the dealer-list import. A fake database, a fake Supabase login for the admin,
// and the dealer's portal session.
// Since the fix of 2026-12-05 these assert the rules (040_contractor_records_guards.sql's
// edited_fields trigger and release_auto_company, run as db-guards.mjs's copies; the import never
// links a sheet row to an automatic company).
// Run with: node --import ./contractor-records-portal.register.mjs --test contractor-records-portal.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { createFakeDb } from '../fake-supabase.mjs'
import { installGuards } from './db-guards.mjs'

delete process.env.SUPABASE_SECRET_KEY // no View as here
delete process.env.PORTAL_SESSION_SECRET // staff sign in with Supabase

const { saveContractor } = await import('@/lib/portal/admin/contractor-actions')
const { saveBrand } = await import('@/lib/contractor/brand-actions')
const { getViewerState } = await import('@/lib/contractor/viewer')
const { syncShopifyContractors } = await import('@/lib/contractors/shopify-sync')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')
const script = pathToFileURL(path.resolve(import.meta.dirname, '../../../../scripts/import-contractors.mjs')).href

let runs = 0
async function runImport() {
  process.argv[2] = 'CS - Dealer List.xlsx'
  const log = console.log
  const printed = []
  console.log = (...args) => printed.push(args.join(' '))
  try {
    await import(`${script}?portal-run=${++runs}`)
  } finally {
    console.log = log
  }
  return printed.join('\n')
}

// D: Ahmed at Fiberglass Worx, on the dealer list, with a Pro account under the same email.
const EMAIL = 'ahmed@fiberglassworx.com'
const ahmed = (over = {}) => ({
  Type: 'RV', 'First Name': 'Ahmed', 'Last Name': 'Hussin', Company: 'Fiberglass Worx', 'Phone #1': 3035550101,
  Email: EMAIL, City: 'Commerce City', 'ST #1': 'CO', 'Zip Code': 80022, ...over,
})

function setup() {
  const db = createFakeDb({
    tables: {
      contractors: [],
      contractor_redirects: [],
      contractor_members: [],
      contractor_activity: [],
      zip_centroids: [],
      pro_users: [{ id: 'pro-d', email: EMAIL, display_name: 'Ahmed Hussin', business_name: 'Fiberglass Worx', phone: null, shopify_customer_id: null, status_override: null, password_hash: 'x', created_at: '2026-11-25' }],
      pro_sessions: [{ id: 's-d', pro_user_id: 'pro-d', token_hash: createHash('sha256').update('ahmeds-session').digest('hex'), expires_at: '2099-01-01' }],
      // Ahmed has opened a sign-in link sent to his email (emailProven).
      pro_magic_links: [{ id: 'l-d', email: EMAIL, token_hash: 'x', expires_at: '2026-11-25T01:00:00Z', used_at: '2026-11-25T00:10:00Z' }],
      staff: [{ id: 'staff-1', auth_user_id: 'auth-admin', name: 'Office Admin', email: 'office@crazyseal.com', role: 'admin', is_active: true }],
      admin_role_permissions: [],
      shopify_customers: [],
      shopify_orders: [],
    },
    unique: { contractors: [['slug']], contractor_redirects: [['slug']], contractor_members: [['pro_user_id']] },
  })
  // The columns' defaults (021_contractors.sql, 023_contractor_fixes.sql, 026_contractor_shopify_links.sql).
  db.hooks.before.push(({ table, op, query }) => {
    if (table === 'contractors' && op === 'insert')
      query.payload = query.payload.map((r) => ({ is_listed: true, theme: 'seal', service_states: [], edited_fields: [], import_key: null, shopify_customer_ids: [], unlinked_customer_ids: [], created_at: new Date().toISOString(), ...r }))
  })
  installGuards(db)
  globalThis.__cs = { db, sheet: [ahmed()], mail: [] }
  // One process stands for Ahmed's browser (his portal session) and the admin's (their staff login).
  globalThis.__vs = { jar: new Map([['cs_pro_session', 'ahmeds-session']]), staffUserId: 'auth-admin', headers: new Headers() }
  clearAdminCache()
  return db
}

// What the admin's editor sends: the row as loaded, with some fields changed.
const input = (r, over = {}) => ({
  slug: r.slug ?? '', isListed: r.is_listed ?? true, segment: r.segment ?? 'rv', company: r.company ?? '',
  firstName: r.first_name ?? '', goesBy: r.goes_by ?? '', lastName: r.last_name ?? '', phone: r.phone ?? '', phoneAlt: r.phone_alt ?? '',
  email: r.email ?? '', street: r.street ?? '', city: r.city ?? '', state: r.state ?? '', zip: r.zip ?? '', serviceStates: (r.service_states ?? []).join(' '),
  serviceMode: r.service_mode ?? '', notes: r.notes ?? '', theme: r.theme ?? 'seal', primary: r.color_primary ?? '',
  accent: r.color_accent ?? '', logoUrl: r.logo_url ?? '', tagline: r.tagline ?? '', ...over,
})
const brand = { theme: 'seal', primary: '', accent: '', logoUrl: '', tagline: 'RV roofs done right', phone: '303-555-0199' }

// Both saves read the row before either writes; the admin's write lands first, then the brand
// studio's (the interleaving TLC found). Gated on the brand studio's read and the admin's write.
async function savesAtOnce(db, rowId, adminChange) {
  let brandRead, adminWrote
  const read = new Promise((r) => (brandRead = r))
  const wrote = new Promise((r) => (adminWrote = r))
  db.hooks.after.push(({ table, op, query }) => {
    if (table === 'contractors' && op === 'select' && String(query.columns).includes('tagline, phone, edited_fields')) brandRead()
    if (table === 'contractors' && op === 'update' && 'city' in query.payload) adminWrote()
  })
  db.hooks.before.push(async ({ table, op, query }) => {
    if (table !== 'contractors' || op !== 'update') return
    if ('city' in query.payload) await read // the admin's save: after the brand studio has read
    else if ('tagline' in query.payload) await wrote // the brand studio's: after the admin's write
  })
  const row = structuredClone(db.tables.contractors.find((r) => r.id === rowId))
  const [admin, studio] = await Promise.all([saveContractor(rowId, input(row, adminChange)), saveBrand(brand)])
  db.hooks.before.length = 1 // keep the column defaults
  db.hooks.after.length = 0
  return { admin, studio }
}

test("AdminEditsStick holds: a brand studio save at the same time as an admin's save keeps both fields in edited_fields, and the import leaves the city", async () => {
  const db = setup()
  // 1. Ahmed's Pro account opens the portal before any contractor has his email: an automatic company.
  const first = await getViewerState()
  assert.equal(first.status, 'ok')
  const auto = db.tables.contractors[0]
  assert.match(auto.import_key, /^auto:/)
  // 2-5. An admin changes the city while Ahmed changes his phone in the brand studio.
  const { admin, studio } = await savesAtOnce(db, auto.id, { city: 'Denver' })
  assert.deepEqual(admin, { ok: true, message: 'Saved' })
  assert.equal(studio.ok, true)
  // The admin's save also sets the segment the automatic company had empty: its list is city and segment.
  assert.deepEqual(db.tables.contractors[0].edited_fields, ['city', 'phone', 'segment'], 'both saves\' entries kept')
  // 6. The dealer-list import never takes an automatic company: it adds Ahmed's listed contractor.
  assert.match(await runImport(), /1 added/)
  const autoRow = db.tables.contractors.find((r) => r.id === auto.id)
  assert.equal(autoRow.city, 'Denver', 'the admin\'s city stays')
  assert.match(autoRow.import_key, /^auto:/)
  const listed = db.tables.contractors.find((r) => r.import_key === 'rv:ahmed@fiberglassworx.com:co')
  assert.equal(listed.is_listed, true)
  // Ahmed's next page moves him to his listed contractor and deletes the empty automatic one.
  assert.equal((await getViewerState()).viewer.contractor.id, listed.id)
  assert.deepEqual(db.tables.contractors.filter((r) => r.email === EMAIL).map((r) => r.id), [listed.id], 'one contractor for one dealer')
})

test('AdminEditsStick holds on a listed contractor from the dealer list', async () => {
  const db = setup()
  await runImport()
  const listed = db.tables.contractors[0]
  assert.equal(listed.is_listed, true)
  const state = await getViewerState()
  assert.equal(state.viewer.contractor.id, listed.id)
  await savesAtOnce(db, listed.id, { city: 'Denver' })
  assert.deepEqual(db.tables.contractors[0].edited_fields, ['city', 'phone'])
  await runImport()
  assert.equal(db.tables.contractors[0].city, 'Denver', "the import leaves the admin's city")
})

test("OnePagePerDealer holds: the dealer's empty automatic company goes when he moves to the sync's contractor, and the import takes that one", async () => {
  const db = setup()
  // Ahmed's Shopify customer record: a dealer.
  db.tables.shopify_customers.push({ id: 1, shopify_id: 'gid://shopify/Customer/5', email: EMAIL, phone: '303-555-0101', first_name: 'Ahmed', last_name: 'Hussin', display_name: 'Ahmed Hussin', is_dealer: true, is_commercial: false, company: 'Fiberglass Worx', province: 'CO', city: 'Commerce City', zip: '80022', street: null, deleted_at: null })
  // 1. Ahmed's Pro account opens the portal: an automatic company (his own workspace, never listed).
  await getViewerState()
  const autoId = db.tables.contractors[0].id
  // 2. The Shopify sync adds a hidden contractor for his Shopify record.
  const report = await syncShopifyContractors(db)
  assert.equal(report.added.length, 1)
  const syncId = db.tables.contractors.find((r) => r.source === 'shopify').id
  // His next portal page moves him there; the automatic company, empty, is deleted.
  const state = await getViewerState()
  assert.equal(state.viewer.contractor.id, syncId)
  assert.equal(db.tables.contractors.some((r) => r.id === autoId), false)
  assert.deepEqual(db.tables.contractors.filter((r) => r.email === EMAIL).map((r) => r.id), [syncId])
  // The import links his sheet row to the contractor his portal uses.
  assert.match(await runImport(), /1 linked to an existing contractor/)
  assert.equal(db.tables.contractors.find((r) => r.id === syncId).import_key, 'rv:ahmed@fiberglassworx.com:co')
})

test("AdminEditsStick holds when an admin saves while the import is writing: the import's write waits for the row it read", async () => {
  const db = setup()
  await runImport()
  const listed = db.tables.contractors[0]
  // The next import has read the row's edited_fields (none); before its write, the admin saves a city.
  let saved
  db.hooks.after.push(async ({ table, op, query }) => {
    if (saved || table !== 'contractors' || op !== 'select' || String(query.columns) !== 'edited_fields, updated_at') return
    const row = structuredClone(db.tables.contractors.find((r) => r.id === listed.id))
    saved = await saveContractor(listed.id, input(row, { city: 'Denver' }))
  })
  await runImport()
  assert.deepEqual(saved, { ok: true, message: 'Saved' })
  const after = db.tables.contractors.find((r) => r.id === listed.id)
  assert.equal(after.city, 'Denver', "the import's stale write didn't land; it read again and left the admin's city")
  assert.ok(after.edited_fields.includes('city'))
})
