// Replays the ContractorLinks model (docs/statecharts/contractor-records, links-today.cfg and
// links-one-admin.cfg, 2026-12-05) against Crazy Seal's real code on the uncommitted working tree of
// chore/nextjs-security-patch: the Shopify sync (syncShopifyContractors, planShopifySync), the
// admin's Link and Unlink, and what the contractor portal does with linked customers (its orders,
// its order count for the discount, warranty registration). A fake database.
// UnlinkedStaysUnlinked holds since the fix of 2026-12-05 (Link, Unlink and the sync's links are each
// one update in the database: 040_contractor_records_guards.sql, run here as db-guards.mjs's copies).
// OrdersShownAreTheirs still breaks: weak Shopify matches were left as they are on purpose (the
// owner's call of 2026-12-05), so its assertions stay marked BREAKS.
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
const { POST: registerWarranty } = await import('@/app/api/portal/warranty/register/route')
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
        { id: 1, shopify_id: X, email: 'ahmed@fiberglassworx.com', phone: '303-555-0101', first_name: 'Ahmed', last_name: 'Hussin', display_name: 'Ahmed Hussin', is_dealer: true, is_commercial: false, company: 'Fiberglass Worx', province: 'CO', city: null, zip: null, street: null, deleted_at: null },
        { id: 2, shopify_id: Z, email: 'orders@denverrvdepot.com', phone: '303-555-0101', first_name: 'Dana', last_name: 'Ruiz', display_name: 'Denver RV Depot', is_dealer: false, is_commercial: false, company: 'Denver RV Depot', province: 'CO', city: null, zip: null, street: null, deleted_at: null },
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

test('OrdersShownAreTheirs BREAKS: the sync links a customer who only shares the phone, and the portal treats their orders as the contractor\'s', async () => {
  const db = setup()
  // 1-3. The sync plans, reads Fiberglass Worx's links, and writes them back with Z added.
  const report = await syncShopifyContractors(db)
  assert.deepEqual(report.linked.map((l) => [l.contractor, l.customer, l.how]), [['fiberglass-worx', 'Denver RV Depot', 'phone']])
  assert.deepEqual(contractor(db).shopify_customer_ids, [X, Z])
  // Its portal's Orders page, its order count for the 26+/51+ discount, and its warranty form.
  assert.ok((await contractorCustomerIds(contractor(db))).includes(Z))
  const { orders } = await loadPortalOrders(null, contractor(db))
  assert.deepEqual(orders.map((o) => [o.name, o.customerName]), [['#2002', 'Denver RV Depot'], ['#2001', 'Denver RV Depot']], "BREAKS: another business's orders, with its name, in Fiberglass Worx's portal")
  assert.equal(await contractorOrderCount(contractor(db)), 2, 'BREAKS: and they count toward its order-count discount')
  const url = 'https://crazyseal.com/api/portal/warranty/register/'
  const res = await registerWarranty(Object.assign(new Request(url, {
    method: 'POST',
    body: JSON.stringify({ name: 'Pat Owner', email: 'pat@example.com', order_number: '#2001', before_photo_urls: ['https://cdn.example.com/b.jpg'], after_photo_urls: ['https://cdn.example.com/a.jpg'], warranty_consent: true }),
  }), { nextUrl: new URL(url) }))
  assert.equal(res.status, 200, "BREAKS: a warranty registered on Denver RV Depot's order number")
  assert.deepEqual(db.tables.warranty_registrations.map((r) => [r.order_number, r.contractor_id]), [['#2001', C]])
})

test("UnlinkedStaysUnlinked holds (one admin): an Unlink made while the sync runs stays unlinked", async () => {
  const db = setup()
  // 1-2. The sync has planned Z for Fiberglass Worx from the rows it read; right before its write,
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
  assert.ok(contractor(db).shopify_customer_ids.includes(Z), 'and the sync\'s own link lands')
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
