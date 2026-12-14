// Replays the ContractorLinks model (docs/statecharts/contractor-records, links-today.cfg and
// links-one-admin.cfg, 2026-12-05) against Crazy Seal's real code on the uncommitted working tree of
// chore/nextjs-security-patch: the Shopify sync (syncShopifyContractors, planShopifySync), the
// admin's Link and Unlink, and what the contractor portal does with linked customers (its orders,
// its order count for the discount, warranty registration). A fake database.
// UnlinkedStaysUnlinked holds since the fix of 2026-12-05 (Link, Unlink and the sync's links are each
// one update in the database: 051_contractor_records_guards.sql, run here as db-guards.mjs's copies).
// OrdersShownAreTheirs: the owner chose on 2026-12-05 to leave weak Shopify matches alone, but main
// had already changed the rule on 2026-12-01 (926e98d, shopify-match.ts): the sync links a customer by
// itself only on an email Shopify has verified, and leaves phone, company and name matches for an
// admin. Merged in on 2026-12-06, so its path now holds.
// Run with: node --import ./contractor-records-portal.register.mjs --test contractor-records-sync.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createFakeDb } from '../fake-supabase.mjs'
import { installGuards } from './db-guards.mjs'

delete process.env.SUPABASE_SECRET_KEY
delete process.env.PORTAL_SESSION_SECRET

const { syncShopifyContractors } = await import('@/lib/contractors/shopify-sync')
const { linkContractorCustomer, unlinkContractorCustomer } = await import('@/lib/portal/admin/contractor-actions')
const { contractorCustomerIds, loadPortalOrders } = await import('@/lib/contractor/orders')
const { contractorOrderCount } = await import('@/lib/pricing/order-count')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')

const C = 'c0000000-0000-4000-8000-0000000000c1'
const X = 'gid://shopify/Customer/10' // has C's email; linked to C already
const Z = 'gid://shopify/Customer/20' // another business that only shares C's phone

function setup() {
  const db = createFakeDb({
    tables: {
      contractors: [
        { id: C, slug: 'fiberglass-worx', company: 'Fiberglass Worx', first_name: 'Ahmed', goes_by: null, last_name: 'Hussin', email: 'ahmed@fiberglassworx.com', phone: '(303) 555-0101', state: 'CO', service_states: ['CO'], is_listed: true, import_key: 'rv:ahmed@fiberglassworx.com:co', shopify_customer_ids: [X], unlinked_customer_ids: [], created_at: '2026-11-10' },
      ],
      contractor_redirects: [],
      shopify_customers: [
        { id: 1, shopify_id: X, email: 'ahmed@fiberglassworx.com', verified_email: true, phone: '303-555-0101', first_name: 'Ahmed', last_name: 'Hussin', display_name: 'Ahmed Hussin', is_dealer: true, is_commercial: false, company: 'Fiberglass Worx', province: 'CO', city: null, zip: null, street: null, deleted_at: null },
        { id: 2, shopify_id: Z, email: 'orders@denverrvdepot.com', verified_email: true, phone: '303-555-0101', first_name: 'Dana', last_name: 'Ruiz', display_name: 'Denver RV Depot', is_dealer: false, is_commercial: false, company: 'Denver RV Depot', province: 'CO', city: null, zip: null, street: null, deleted_at: null },
      ],
      shopify_orders: ['#2001', '#2002'].map((name, i) => ({ id: i + 1, shopify_id: `gid://shopify/Order/${2001 + i}`, name, customer_shopify_id: Z, customer_display_name: 'Denver RV Depot', shopify_created_at: `2026-10-0${i + 1}`, total_price: '640.00', current_total_price: '640.00', financial_status: 'PAID', fulfillment_status: 'FULFILLED', cancelled_at: null, deleted_at: null, test: false, tags: [], shopify_order_line_items: [] })),
      pro_users: [{ id: 'pro-d', email: 'ahmed@fiberglassworx.com', display_name: 'Ahmed Hussin', business_name: 'Fiberglass Worx', phone: null, shopify_customer_id: null, status_override: null, password_hash: 'x', created_at: '2026-11-25' }],
      pro_sessions: [{ id: 's-d', pro_user_id: 'pro-d', token_hash: createHash('sha256').update('ahmeds-session').digest('hex'), expires_at: '2099-01-01' }],
      contractor_members: [{ pro_user_id: 'pro-d', contractor_id: C, role: 'owner', status: 'active', created_at: '2026-11-25' }],
      contractor_activity: [],
      warranty_registrations: [],
      staff: [{ id: 'staff-1', auth_user_id: 'auth-admin', name: 'Office Admin', email: 'office@crazyseal.com', role: 'admin', is_active: true }],
      admin_role_permissions: [],
    },
  })
  installGuards(db)
  globalThis.__cs = { db, mail: [] }
  globalThis.__vs = { jar: new Map([['cs_pro_session', 'ahmeds-session']]), staffUserId: 'auth-admin', headers: new Headers() }
  clearAdminCache()
  return db
}
const contractor = (db) => db.tables.contractors.find((r) => r.id === C)

test('OrdersShownAreTheirs holds (main, 2026-12-01): a customer who only shares the phone is not linked, so its orders stay out of the portal', async () => {
  const db = setup()
  const report = await syncShopifyContractors(db)
  assert.deepEqual(report.linked, [], 'a phone match is left for an admin to link by hand')
  assert.deepEqual(contractor(db).shopify_customer_ids, [X])
  assert.equal((await contractorCustomerIds(contractor(db))).includes(Z), false)
  const { orders } = await loadPortalOrders(null, contractor(db))
  assert.deepEqual(orders, [], "no other business's orders in Fiberglass Worx's portal")
  assert.equal(await contractorOrderCount(contractor(db)), 0, 'nor in its order count')
})

test("UnlinkedStaysUnlinked holds (one admin): an Unlink made while the sync runs stays unlinked", async () => {
  const db = setup()
  // A second Shopify customer with Fiberglass Worx's verified email: the sync links it by itself.
  const Y = 'gid://shopify/Customer/30'
  db.tables.shopify_customers.push({ ...db.tables.shopify_customers[0], id: 3, shopify_id: Y, display_name: 'Ahmed Hussin (2)' })
  // 1-2. The sync has planned Y for Fiberglass Worx from the rows it read; right before its write,
  // 3-4. an admin unlinks X.
  let unlinked
  db.hooks.before.push(async ({ table }) => {
    if (table === 'rpc:contractor_add_customers' && !unlinked) unlinked = await unlinkContractorCustomer(C, X)
  })
  await syncShopifyContractors(db)
  assert.deepEqual(unlinked, { ok: true, message: 'Unlinked' })
  // 5. The sync's write adds to the row as it is now.
  assert.deepEqual(contractor(db).unlinked_customer_ids, [X])
  assert.equal(contractor(db).shopify_customer_ids.includes(X), false, 'X stays unlinked')
  assert.ok(contractor(db).shopify_customer_ids.includes(Y), 'and the sync\'s own link lands')
})

test('UnlinkedStaysUnlinked holds (one admin): the sync never links a customer an admin unlinked from that contractor', async () => {
  const db = setup()
  assert.deepEqual(await unlinkContractorCustomer(C, X), { ok: true, message: 'Unlinked' })
  // X has Fiberglass Worx's email, the strongest match, and still isn't linked again.
  await syncShopifyContractors(db)
  assert.equal(contractor(db).shopify_customer_ids.includes(X), false)
})

test('UnlinkedStaysUnlinked holds (two admins): an Unlink and a Link at the same moment keep the unlinked customer off', async () => {
  const db = setup()
  // Tab 2's Link has read the row (X linked) before tab 1's Unlink writes; its own write lands after.
  let unlinkDone
  const unlinkLanded = new Promise((r) => (unlinkDone = r))
  db.hooks.after.push(({ table }) => {
    if (table === 'rpc:contractor_unlink_customer') unlinkDone()
  })
  db.hooks.before.push(async ({ table }) => {
    if (table === 'rpc:contractor_link_customer') await unlinkLanded
  })
  const [unlink, link] = await Promise.all([unlinkContractorCustomer(C, X), linkContractorCustomer(C, 'orders@denverrvdepot.com')])
  assert.deepEqual([unlink.ok, link.ok], [true, true])
  assert.deepEqual(contractor(db).shopify_customer_ids, [Z], 'X stays unlinked; Z is linked')
  assert.deepEqual(contractor(db).unlinked_customer_ids, [X], 'and X stays on the unlinked list')
})

test("a View as demo company takes on no Shopify customer, read through the sync's own database client (2026-12-14)", async () => {
  const db = setup()
  // A staff member's demo (src/lib/contractor/demo.ts), and a verified Shopify customer with its email,
  // which would otherwise link by itself.
  const DEMO = 'c0000000-0000-4000-8000-0000000000d1'
  db.tables.contractors.push({ ...contractor(db), id: DEMO, slug: 'demo-abc-123', company: 'Sample Roofing Co.', email: 'demo@demo.crazyseal.invalid', phone: null, is_listed: false, import_key: 'demo:amber@crazyseal.com', shopify_customer_ids: [] })
  db.tables.shopify_customers.push({ ...db.tables.shopify_customers[0], id: 4, shopify_id: 'gid://shopify/Customer/40', email: 'demo@demo.crazyseal.invalid', phone: null, company: null, display_name: 'Sam Sample' })
  // The script passes its own client: the sync must find the demo through it, not the app's admin client.
  globalThis.__cs = { db: createFakeDb({ tables: { contractors: [] } }), mail: [] }
  const report = await syncShopifyContractors(db)
  assert.deepEqual(report.linked, [])
  assert.deepEqual(db.tables.contractors.find((r) => r.id === DEMO).shopify_customer_ids, [])
})
