// Which Shopify customers the sync links to a contractor by itself: only a verified email.
// Phone, company and name matches are left for staff. (Blocker 5 of the 2026-12 review.)
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup } from '../helpers.mjs'
import { createFakeDb } from '../../docs/statecharts/replay/fake-supabase.mjs'

const { planShopifySync } = await import('@/lib/contractors/shopify-match')
const { auditContractorLinks } = await import('@/lib/contractors/link-audit')

const contractor = (extra = {}) => ({
  id: 'c-1', email: 'chase@roadsiderv.com', phone: '(205) 555-0101', company: 'Roadside RV Repair', first_name: 'Chase', goes_by: null, last_name: 'Stiver',
  state: 'AL', service_states: ['AL'], shopify_customer_ids: [], unlinked_customer_ids: [], created_at: '2026-01-01', ...extra,
})
const customer = (extra = {}) => ({
  shopify_id: 'gid://shopify/Customer/1', email: 'someone@example.com', verified_email: true, phone: null, first_name: 'Sam', last_name: 'Buyer', company: null, province: 'AL', ...extra,
})
const plan = (contractors, customers, opts = {}) => planShopifySync({ contractors, customers, accounts: [], roster: new Set(), ...opts })

test('a verified email links by itself', () => {
  const p = plan([contractor()], [customer({ email: 'Chase@RoadsideRV.com' })])
  assert.deepEqual(p.links, [{ contractorId: 'c-1', customerId: 'gid://shopify/Customer/1', how: 'email' }])
  assert.deepEqual(p.ambiguous, [])
})

test('a contractor who sets their phone to a stranger\'s does not get that stranger\'s orders', () => {
  // The owner can change the phone on "Your page". The victim's Shopify record has that phone.
  const p = plan([contractor({ phone: '813-555-0199' })], [customer({ shopify_id: 'gid://shopify/Customer/7', email: 'victim@example.com', phone: '+1 (813) 555-0199' })])
  assert.deepEqual(p.links, [], 'nothing is linked')
  assert.deepEqual(p.ambiguous, [{ customerId: 'gid://shopify/Customer/7', contractorIds: ['c-1'], how: 'phone' }], 'staff are shown the candidate and decide')
})

test('a buyer who types a contractor\'s company name at checkout is not linked to that contractor', () => {
  const p = plan([contractor()], [customer({ email: 'impostor@example.com', company: 'Roadside RV Repair, LLC' })])
  assert.deepEqual(p.links, [])
  assert.deepEqual(p.ambiguous.map((a) => a.how), ['company'])
})

test('a dealer matched only by name goes to staff too', () => {
  const c = customer({ email: 'chase.personal@example.com', first_name: 'Chase', last_name: 'Stiver' })
  const p = plan([contractor()], [c], { roster: new Set([c.shopify_id]) })
  assert.deepEqual(p.links, [])
  assert.deepEqual(p.ambiguous.map((a) => a.how), ['name'])
  assert.deepEqual(p.adds, [], 'and is not added as a second contractor')
})

test('an email Shopify has not verified does not link, but still points staff at the contractor', () => {
  for (const verified_email of [false, null, undefined]) {
    const p = plan([contractor()], [customer({ email: 'chase@roadsiderv.com', verified_email })])
    assert.deepEqual(p.links, [], `verified_email ${verified_email}`)
    assert.deepEqual(p.ambiguous, [{ customerId: 'gid://shopify/Customer/1', contractorIds: ['c-1'], how: 'email' }])
  }
})

test('a customer id saved on a Pro Hub account links only while Shopify verifies that customer\'s email; otherwise staff decide (final check, R2)', () => {
  const p = planShopifySync({
    contractors: [contractor()],
    customers: [customer({ email: 'old-address@example.com', verified_email: false })],
    accounts: [{ email: 'chase@roadsiderv.com', shopify_customer_id: 'gid://shopify/Customer/1' }],
    roster: new Set(),
  })
  assert.deepEqual(p.links, [], 'not linked by itself')
  assert.deepEqual(p.ambiguous.map((a) => [a.customerId, a.contractorIds]), [['gid://shopify/Customer/1', ['c-1']]], 'but staff are pointed at it')
  // Verified (and the account's own address): links as any verified email does.
  const q = planShopifySync({
    contractors: [contractor()],
    customers: [customer({ email: 'chase@roadsiderv.com', verified_email: true })],
    accounts: [{ email: 'chase@roadsiderv.com', shopify_customer_id: 'gid://shopify/Customer/1' }],
    roster: new Set(),
  })
  assert.deepEqual(q.links.map((l) => l.contractorId), ['c-1'])
})

test('an email match wins over a phone match to someone else, and existing or unlinked customers are left alone', () => {
  const other = contractor({ id: 'c-2', email: 'other@example.com', phone: '205-555-0101', company: 'Other Co', created_at: '2026-02-01' })
  const p = plan([contractor({ phone: '205-555-0000' }), other], [customer({ email: 'chase@roadsiderv.com', phone: '205-555-0101' })])
  assert.deepEqual(p.links, [{ contractorId: 'c-1', customerId: 'gid://shopify/Customer/1', how: 'email' }])

  const linked = plan([contractor({ shopify_customer_ids: ['gid://shopify/Customer/1'] })], [customer({ email: 'chase@roadsiderv.com' })])
  assert.deepEqual([linked.links, linked.ambiguous], [[], []], 'already linked: nothing to do')
  const unlinked = plan([contractor({ unlinked_customer_ids: ['gid://shopify/Customer/1'] })], [customer({ email: 'chase@roadsiderv.com' })])
  assert.deepEqual([unlinked.links, unlinked.ambiguous], [[], []], 'an admin unlinked them: never linked again')
})

test('new dealers: the same verified email is one new contractor; a shared phone or company is held, not merged', () => {
  const a = customer({ shopify_id: 'A', email: 'pat@newdealer.com', phone: '602-555-0111', company: 'New Dealer Roofing', first_name: 'Pat', last_name: 'Lee', province: 'AZ' })
  const b = customer({ shopify_id: 'B', email: 'PAT@newdealer.com', phone: null, company: null, first_name: 'Pat', last_name: 'Lee', province: 'AZ' })
  const c = customer({ shopify_id: 'C', email: 'someone.else@example.com', phone: '(602) 555-0111', company: null, first_name: 'Robin', last_name: 'Ray', province: 'AZ' })
  const d = customer({ shopify_id: 'D', email: 'unrelated@example.com', phone: '480-555-0122', company: 'Another Company', first_name: 'Dee', last_name: 'Day', province: 'AZ' })
  const p = plan([], [a, b, c, d], { roster: new Set(['A', 'B', 'C', 'D']) })
  assert.deepEqual(p.adds, [['A', 'B'], ['D']])
  assert.deepEqual(p.held, [['C']], 'shares only a phone with the first: left for the next sync to list against it')
})

test('the report of existing links: by email, by something weaker, or by nothing', async () => {
  const db = createFakeDb({
    tables: {
      contractors: [
        { id: 'c-1', slug: 'roadside-rv-repair', email: 'chase@roadsiderv.com', phone: '(205) 555-0101', company: 'Roadside RV Repair', first_name: 'Chase', goes_by: null, last_name: 'Stiver', is_listed: true, shopify_customer_ids: ['S1', 'S2', 'S3', 'S4', 'S5'] },
        { id: 'c-2', slug: 'team-email', email: null, phone: null, company: 'Team Co', first_name: 'Tee', goes_by: null, last_name: 'Em', is_listed: false, shopify_customer_ids: ['S6', 'S7'] },
      ],
      contractor_members: [{ contractor_id: 'c-2', pro_user_id: 'pro-1', status: 'active' }],
      pro_users: [{ id: 'pro-1', email: 'owner@teamco.com', shopify_customer_id: null }],
      shopify_customers: [
        { shopify_id: 'S1', verified_email: true, email: 'Chase@RoadsideRV.com', phone: null, first_name: 'Chase', last_name: 'Stiver', display_name: 'Chase Stiver', company: null, number_of_orders: 12, amount_spent: '18450.00', deleted_at: null },
        { shopify_id: 'S2', email: 'other@example.com', phone: '205-555-0101', first_name: 'Sam', last_name: 'Buyer', display_name: 'Sam Buyer', company: null, number_of_orders: 3, amount_spent: '900.00', deleted_at: null },
        { shopify_id: 'S3', email: 'x@example.com', phone: null, first_name: 'X', last_name: 'Y', display_name: 'X Y', default_address: { company: 'Roadside RV Repair LLC' }, number_of_orders: 1, amount_spent: null, deleted_at: null },
        { shopify_id: 'S4', email: 'z@example.com', phone: null, first_name: 'Zed', last_name: 'Zee', display_name: 'Zed Zee', company: null, number_of_orders: 2, amount_spent: '50.00', deleted_at: null },
        { shopify_id: 'S5', email: 'gone@example.com', phone: null, first_name: 'Gone', last_name: 'Away', display_name: 'Gone Away', company: null, number_of_orders: 0, amount_spent: null, deleted_at: '2026-11-01' },
        { shopify_id: 'S7', verified_email: false, email: 'owner@teamco.com', phone: null, first_name: 'Some', last_name: 'Buyer', display_name: 'Some Buyer', company: null, number_of_orders: 1, amount_spent: '5.00', deleted_at: null },
        { shopify_id: 'S6', verified_email: true, email: 'OWNER@teamco.com', phone: null, first_name: 'Tee', last_name: 'Em', display_name: 'Tee Em', company: null, number_of_orders: 4, amount_spent: '10.00', deleted_at: null },
      ],
    },
  })
  const before = JSON.stringify(db.tables)
  const links = await auditContractorLinks(db)
  assert.deepEqual(links.map((l) => [l.customer.shopifyId, l.basis]), [['S1', 'email'], ['S2', 'phone'], ['S3', 'company'], ['S4', 'none'], ['S5', 'customer_deleted'], ['S6', 'email'], ['S7', 'email_unverified']])
  assert.equal(links.find((l) => l.customer.shopifyId === 'S6').portalMembers, 1, 'matched through a team member\'s sign-in email')
  assert.equal(JSON.stringify(db.tables), before, 'the report changes nothing')
  assert.ok(db.log.every((q) => q.op === 'select'), 'it only reads')
})

test('a verified email that two contractors share links to neither by itself: staff choose (R2)', () => {
  const p = plan([contractor(), contractor({ id: 'c-2', phone: null, company: 'Other Co', state: 'FL', service_states: ['FL'], first_name: 'Other', last_name: 'Person' })], [customer({ email: 'chase@roadsiderv.com', province: null })])
  assert.deepEqual(p.links, [])
  assert.deepEqual(p.ambiguous, [{ customerId: 'gid://shopify/Customer/1', contractorIds: ['c-1', 'c-2'], how: 'email' }])
})

test('orders reach a portal only through a customer whose email Shopify has verified (R2)', async () => {
  const { contractorCustomerIds } = await import('@/lib/contractor/orders')
  const { getLocalCustomerByEmail } = await import('@/lib/shopify/commerce')
  setup({
    tables: {
      contractor_members: [{ contractor_id: 'c-1', pro_user_id: 'pro-1', status: 'active' }],
      // An id saved on the account earlier, from before only verified emails counted.
      pro_users: [{ id: 'pro-1', email: 'owner@teamco.com', shopify_customer_id: 'S-typo' }],
      shopify_customers: [
        // A stranger who typed the owner's address at checkout: Shopify never verified it.
        { shopify_id: 'S-typo', email: 'Owner@TeamCo.com', verified_email: false, deleted_at: null },
        { shopify_id: 'S-null', email: 'owner@teamco.com', verified_email: null, deleted_at: null },
        { shopify_id: 'S-real', email: 'owner@teamco.com', verified_email: true, deleted_at: null },
        { shopify_id: 'S-staff', email: 'someone@else.com', verified_email: false, deleted_at: null },
      ],
    },
  })
  // Staff's own link (shopify_customer_ids) stays as staff made it; it is in the link report.
  const ids = await contractorCustomerIds({ id: 'c-1', shopify_customer_ids: ['S-staff'] })
  assert.deepEqual(ids.sort(), ['S-real', 'S-staff'])
  assert.equal((await getLocalCustomerByEmail('owner@teamco.com'))?.id, 'S-real')
  globalThis.__cs.db.tables.shopify_customers = globalThis.__cs.db.tables.shopify_customers.filter((c) => c.shopify_id !== 'S-real')
  assert.equal(await getLocalCustomerByEmail('owner@teamco.com'), null, 'no verified customer: no orders, rather than a stranger\'s')
})

test('the company order reader skips a linked customer that a Pro account saved but Shopify does not verify; staff links stay (final check, R2)', async () => {
  const { contractorCustomerIds } = await import('@/lib/contractor/orders')
  setup({
    tables: {
      contractor_members: [],
      // A Pro account's saved id that an earlier sync turned into a company link.
      pro_users: [{ id: 'pro-9', email: 'owner@teamco.com', shopify_customer_id: 'S-promoted' }],
      shopify_customers: [
        { shopify_id: 'S-promoted', email: 'owner@teamco.com', verified_email: false, deleted_at: null },
        { shopify_id: 'S-staff', email: 'someone@else.com', verified_email: false, deleted_at: null },
        { shopify_id: 'S-verified', email: 'buyer@teamco.com', verified_email: true, deleted_at: null },
      ],
    },
  })
  const ids = await contractorCustomerIds({ id: 'c-1', shopify_customer_ids: ['S-promoted', 'S-staff', 'S-verified'] })
  assert.deepEqual(ids.sort(), ['S-staff', 'S-verified'])
})
