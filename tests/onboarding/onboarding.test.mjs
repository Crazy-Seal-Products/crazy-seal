// Contractor onboarding (/portal/get-started/, migration 065): the steps go in order, practice never
// makes anything real (no quote, Shopify call, warranty, outbox job or email), View as never counts,
// a role only does what its real screen allows, finishing makes the company Qualified once, staff can
// mark or take away Qualified, and the discount gate leaves out only what Pricing picked, only until
// the contractor is Qualified.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, json, mail } from '../helpers.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'publishable'
process.env.SUPABASE_SECRET_KEY = 'test-secret'
process.env.SHOPIFY_STORE_DOMAIN = 'cs-test.myshopify.com'
process.env.SHOPIFY_CLIENT_ID = 'id'
process.env.SHOPIFY_CLIENT_SECRET = 'secret'

const steps = await import('@/lib/onboarding/steps')
const gate = await import('@/lib/onboarding/gate')
const content = await import('@/lib/onboarding/content-shared')
const actions = await import('@/lib/onboarding/actions')
const admin = await import('@/lib/portal/admin/onboarding-actions')
const { readOnboarding, onboardingSummaries, unlockedIfGated } = await import('@/lib/onboarding/data')
const { contractorsWithDiscount } = await import('@/lib/onboarding/keep')
const { buildOnboardingView } = await import('@/lib/onboarding/view')
const { createQuote } = await import('@/lib/quotes/create')
const { refreshPortalQuote } = await import('@/lib/quotes/portal-actions')
const { earlyRefreshTotal, lockedSincePriced } = await import('@/lib/onboarding/requote')
const { carryOnboarding, snapshotOnboarding } = await import('@/lib/onboarding/carry')
const { syncProAccounts } = await import('@/lib/contractor/link')
const { createSession } = await import('@/lib/pro/auth')
const { startViewAs } = await import('@/lib/pro/view-as')
const { getPortalAdmin } = await import('@/lib/portal/admin/auth')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')
const { normalizeSettings } = await import('@/lib/pricing/settings')

const US = '11111111-1111-4111-8111-111111111111'
const TIER = '33333333-3333-4333-8333-333333333333'

// ─── the store, as Shopify's Admin API answers for the quote catalog ───

const variant = (id, title, price, options) => ({ id: `gid://shopify/ProductVariant/${id}`, title, sku: null, price: String(price), compareAtPrice: null, availableForSale: true, image: null, selectedOptions: options, metafield: null })
const product = (handle, title, variants, options) => ({ id: `gid://shopify/Product/${handle}`, handle, title, description: '', descriptionHtml: '', status: 'ACTIVE', options, featuredMedia: null, media: { nodes: [] }, variants: { nodes: variants } })
const sized = (size, color) => [{ name: 'Container Size', value: size }, { name: 'Color', value: color }]
const SIZE_COLOR = [{ name: 'Container Size', values: [] }, { name: 'Color', values: ['White', 'Gray', 'Tan'] }]
const PRODUCTS = [
  product('crazy-seal', 'Crazy Seal', [variant(1, '5 Gallon / White', 1125, sized('5 Gallon', 'White')), variant(2, '3 Gallon / White', 675, sized('3 Gallon', 'White')), variant(3, '1 Gallon / White', 225, sized('1 Gallon', 'White'))], SIZE_COLOR),
  product('crazy-patch', 'Crazy Patch', [variant(4, '1 Gallon / White', 225, sized('1 Gallon', 'White'))], SIZE_COLOR),
  product('crazy-caulk', 'Crazy Caulk', [variant(5, '1 Tube / White', 25, sized('1 Tube', 'White'))], SIZE_COLOR),
  product('crazy-clean', 'Crazy Clean', [variant(6, '1 Gallon / Clear', 45, sized('1 Gallon', 'Clear'))], [{ name: 'Container Size', values: [] }, { name: 'Color', values: ['Clear'] }]),
]

/** Shopify: a token and the product catalog, nothing else. Anything else it's asked is a test failure. */
const shopify = (url, init) => {
  if (url.includes('/admin/oauth/access_token')) return json({ access_token: 'shpat_test', expires_in: 86399 })
  if (url.includes('cs-test.myshopify.com') && String(init?.body ?? '').includes('products(')) return json({ data: { products: { nodes: PRODUCTS, pageInfo: { hasNextPage: false, endCursor: null } } } })
  throw new Error(`unexpected request: ${url} ${String(init?.body ?? '').slice(0, 80)}`)
}

/** A company with an owner, a sales rep and an operations member; `as` is who is signed in. */
async function world({ as = 'pro-owner', tables = {}, settings = {}, video = null } = {}) {
  clearAdminCache()
  const db = setup({
    fetch: shopify,
    tables: {
      pro_users: [
        { id: 'pro-owner', email: 'chase@roadsiderv.com', display_name: 'Chase Stiver', shopify_customer_id: null },
        { id: 'pro-rep', email: 'rep@roadsiderv.com', display_name: 'Riley Rep', shopify_customer_id: null },
        { id: 'pro-ops', email: 'ops@roadsiderv.com', display_name: 'Olive Ops', shopify_customer_id: null },
      ],
      pro_sessions: [],
      contractors: [{ id: US, name: 'Roadside RV Repair', company: 'Roadside RV Repair', company_name: 'Roadside RV Repair', email: 'office@roadsiderv.com', phone: '205-555-0101', status: 'active', pricing_tier_id: null, payment_terms: 'card', rep_id: null, shopify_customer_ids: [] }],
      contractor_members: [
        { pro_user_id: 'pro-owner', contractor_id: US, role: 'owner', status: 'active' },
        { pro_user_id: 'pro-rep', contractor_id: US, role: 'sales_rep', status: 'active' },
        { pro_user_id: 'pro-ops', contractor_id: US, role: 'operations', status: 'active' },
      ],
      contractor_onboarding: [],
      contractor_onboarding_steps: [],
      contractor_activity: [],
      accelerator_program: [{ id: 1, name: 'Business Accelerator Program', title: 'Launch', description: '', intro_video: video }],
      accelerator_modules: [{ id: 'm1', slug: 'welcome', position: 0, title: 'Welcome', lessons: [], is_published: true }],
      pricing_settings: [{ id: true, offer_hours: 72, offer_discount_pct: 10, qualified_discounts: [], ...settings }],
      pricing_tiers: [{ id: TIER, name: 'Military 20%', audience: 'contractor', active: true, discount_pct: 20, min_subtotal: null, sort: 0 }],
      pricing_log: [],
      price_book: [],
      staff: [],
      admin_role_permissions: [],
      admin_view_as_log: [],
      quotes: [],
      quote_events: [],
      shopify_orders: [],
      shopify_customers: [],
      warranty_registrations: [],
      outbox: [],
      ...tables,
    },
  })
  if (as) globalThis.__cs.cookies.set('cs_pro_session', await createSession(as))
  return db
}

/** A refresh touches only the quote and its history: nothing sent or ordered. */
function nothingRealBeyondQuotes(db) {
  assert.equal(db.tables.warranty_registrations.length, 0)
  assert.equal(db.tables.outbox.length, 0)
  assert.equal(mail().length, 0)
}

/** What practice must never touch. */
function nothingReal(db) {
  assert.equal(db.tables.quotes.length, 0, 'no quote')
  assert.equal(db.tables.quote_events.length, 0, 'no quote history')
  assert.equal(db.tables.warranty_registrations.length, 0, 'no warranty')
  assert.equal(db.tables.outbox.length, 0, 'nothing queued to send')
  assert.equal(mail().length, 0, 'no email')
  const shopifyWrites = globalThis.__cs.fetched.filter((f) => f.url.includes('myshopify.com') && /mutation|draftOrder|orderCreate/i.test(String(f.init?.body ?? '')))
  assert.equal(shopifyWrites.length, 0, 'nothing sent to Shopify')
}

const KIT = { inputs: { application: 'rv', installMethod: 'over-existing', rvLengthFt: 30, seamsFt: 20, color: 'White' }, shipTo: { street: '1 Main St', city: 'Mobile', state: 'AL', zip: '36602' } }
const WARRANTY = { order_number: 'PRACTICE-1001', name: 'Pat Owner', email: 'pat@example.com', project_type: 'RV Roof', before_photos: 2, after_photos: 1, rating: 5, warranty_consent: true }

// ─── the rules, plain ───

test('the steps go in order; the video counts only once staff added one', () => {
  assert.deepEqual(steps.requiredSteps(false), ['page', 'quote', 'order', 'warranty'], 'no quiz and no marketing step: they learn by doing')
  assert.deepEqual(steps.requiredSteps(true), ['video', 'page', 'quote', 'order', 'warranty'])
  assert.equal(steps.isOnboardingStep('marketing'), false, 'marketing isn’t a step any more')
  const now = { at: '2026-12-08', byName: 'Chase' }
  assert.equal(steps.nextStep({}, false), 'page')
  assert.equal(steps.nextStep({}, true), 'video')
  assert.equal(steps.stepOpen('quote', {}, false), false)
  assert.equal(steps.stepOpen('quote', { page: now }, false), true)
  assert.equal(steps.stepOpen('quote', { page: now }, true), false, 'with a video, it comes first')
  const all = Object.fromEntries(steps.requiredSteps(false).map((s) => [s, now]))
  assert.equal(steps.allStepsDone(all, false), true)
  assert.equal(steps.allStepsDone(all, true), false)
  assert.deepEqual(steps.onboardingProgress({ page: now }, false), { done: 1, total: 4, minutesLeft: 7 })
  assert.deepEqual(steps.onboardingProgress({ marketing: now }, false), { done: 0, total: 4, minutesLeft: 9 }, 'an old marketing step doesn’t count')
})

test('the gate leaves out only the picked discounts, only until Qualified, and promises only what would apply', () => {
  const raw = { contractorTierId: TIER, orderCount: 30 }
  const base = { jobLevels: [{ minOrders: 26, pct: 20 }, { minOrders: 51, pct: 30 }], tiers: [{ id: TIER, active: true, audience: 'contractor', discount_pct: 20 }], offerPct: 10 }
  assert.deepEqual(gate.gateDiscounts(raw, { ...base, gated: [], unlocked: false }), { ...raw, locked: [] }, 'nothing picked: nothing changes')
  assert.deepEqual(gate.gateDiscounts(raw, { ...base, gated: ['jobs', 'tier'], unlocked: true }), { ...raw, locked: [] }, 'Qualified: nothing changes')
  assert.deepEqual(gate.gateDiscounts({ contractorTierId: TIER, orderCount: 3 }, { ...base, gated: ['tier'], unlocked: false }), { contractorTierId: null, orderCount: 3, locked: ['tier'] })
  assert.deepEqual(gate.gateDiscounts({ contractorTierId: null, orderCount: 30 }, { ...base, gated: ['jobs'], unlocked: false }), { contractorTierId: null, orderCount: null, locked: ['jobs'] })
  // A picked discount no bigger than the one that isn't picked changes nothing, so it isn't promised (the engine takes the best one).
  assert.deepEqual(gate.gateDiscounts(raw, { ...base, gated: ['tier'], unlocked: false }), { contractorTierId: null, orderCount: 30, locked: [] }, '20% tier, 20% order level not picked')
  assert.deepEqual(gate.gateDiscounts(raw, { ...base, gated: ['jobs'], unlocked: false }).locked, [], '20% order level, 20% tier not picked')
  assert.deepEqual(gate.gateDiscounts({ contractorTierId: TIER, orderCount: 60 }, { ...base, gated: ['jobs'], unlocked: false }).locked, ['jobs'], 'a 30% order level beats the 20% tier')
  assert.deepEqual(gate.gateDiscounts(raw, { ...base, gated: ['jobs', 'tier'], unlocked: false }).locked, ['jobs', 'tier'], 'both picked: each beats the sale')
  const few = gate.gateDiscounts({ contractorTierId: null, orderCount: 3 }, { ...base, gated: ['jobs', 'tier'], unlocked: false })
  assert.deepEqual(few.locked, [], 'no tier and under 26 orders: nothing is promised')
  assert.equal(few.orderCount, null, 'the order count is still left out of the price')
  assert.deepEqual(gate.gateDiscounts({ contractorTierId: null, orderCount: null }, { ...base, gated: ['jobs'], unlocked: false }).locked, [], 'an order count that couldn’t be read promises nothing')
  assert.deepEqual(gate.gateDiscounts(raw, { ...base, gated: ['tier'], unlocked: false, offerPct: 25 }).locked, [], 'a tier smaller than the live offer wouldn’t apply, so it isn’t promised')
  assert.deepEqual(gate.gateDiscounts(raw, { ...base, gated: ['tier'], unlocked: false, tiers: [{ id: TIER, active: false, audience: 'contractor', discount_pct: 20 }] }).locked, [], 'an inactive tier isn’t promised')
  assert.deepEqual(gate.normalizeGated(['tier', 'offer', 'jobs', 'tier', 7]), ['jobs', 'tier'], 'only the two contractor discounts, once each')
  assert.deepEqual(normalizeSettings({ id: true }).qualified_discounts, [], 'before 065: nothing is gated')
  assert.equal(normalizeSettings({ id: true }).has_onboarding_gate, false)
  assert.deepEqual(normalizeSettings({ id: true, qualified_discounts: ['tier'] }).qualified_discounts, ['tier'])
})

test('a welcome video is a YouTube or Vimeo link or a secure video file; anything else is "coming soon"', () => {
  assert.deepEqual(content.parseVideo('https://www.youtube.com/watch?v=C5FvTulPDaY'), { kind: 'youtube', id: 'C5FvTulPDaY' })
  assert.deepEqual(content.parseVideo('https://youtu.be/C5FvTulPDaY?t=3'), { kind: 'youtube', id: 'C5FvTulPDaY' })
  assert.deepEqual(content.parseVideo('https://vimeo.com/937517485'), { kind: 'vimeo', id: '937517485' })
  assert.deepEqual(content.parseVideo('https://media.crazyseal.com/site-assets/training/intro-video/1-a.mp4'), { kind: 'file', src: 'https://media.crazyseal.com/site-assets/training/intro-video/1-a.mp4' })
  for (const bad of ['', 'http://youtu.be/C5FvTulPDaY', 'javascript:alert(1)', 'https://example.com/page', 'https://youtube.com/watch?v=<script>']) assert.equal(content.parseVideo(bad), null, bad)
  assert.equal(content.normalizeIntroVideo({ url: 'https://example.com/page' }), null)
  assert.equal(content.normalizeIntroVideo({ url: 'https://vimeo.com/937517485' }).title, content.INTRO_VIDEO_TITLE)
})

test('the portal’s view never carries who saved the video, and mentions a refresh only when a discount needs Qualified', () => {
  const record = { available: true, qualifiedAt: '2026-12-08T00:00:00Z', qualifiedBy: 'onboarding', note: null, updatedAt: null, updatedBy: null, steps: {} }
  const video = { url: 'https://youtu.be/abcdef12345', title: 'Welcome', poster: null, updatedAt: '2026-12-08T00:00:00Z', updatedBy: 'staff@crazyseal.com' }
  const input = { record, video, gated: [], role: 'owner', tierId: null, orderCount: null, jobLevels: [], tiers: [], offerPct: 10, viewAs: false }
  const view = buildOnboardingView(input)
  assert.deepEqual(view.video, { url: 'https://youtu.be/abcdef12345', title: 'Welcome', poster: null })
  assert.equal(JSON.stringify(view).includes('staff@crazyseal.com'), false)
  assert.equal(view.gatesDiscounts, false)
  assert.equal(buildOnboardingView({ ...input, gated: ['tier'] }).gatesDiscounts, true)
})

// ─── the practice steps ───

test('the owner works through every step in order and the company becomes Qualified, with nothing real made', async () => {
  const db = await world()
  assert.match((await actions.savePracticeKit(KIT)).error ?? '', /in order/i, 'the kit comes after the page step')
  assert.match((await actions.confirmOnboardingStep('marketing')).error ?? '', /isn’t done this way/, 'marketing isn’t a step any more')
  assert.equal((await actions.confirmOnboardingStep('page')).ok, true)
  assert.equal((await actions.confirmOnboardingStep('video')).ok, false, 'no video yet, so there is nothing to watch')

  const kit = await actions.savePracticeKit(KIT)
  assert.equal(kit.ok, true, kit.error)
  assert.equal(kit.next, '/portal/get-started/order/')
  const saved = db.tables.contractor_onboarding_steps.find((s) => s.step === 'quote')
  assert.equal(saved.data.summary.includes('30'), true)
  assert.ok(saved.data.total > 0, 'priced by the engine')
  assert.ok(saved.data.lines.every((l) => !('unitCost' in l) && !('unit_cost' in l)), 'no costs kept')

  assert.match((await actions.registerPracticeWarranty(WARRANTY)).error ?? '', /in order/i, 'the warranty comes after the order')
  assert.equal((await actions.placePracticeOrder()).ok, true)
  assert.match((await actions.registerPracticeWarranty({ ...WARRANTY, order_number: '4412' })).error, /practice order/)
  assert.match((await actions.registerPracticeWarranty({ ...WARRANTY, after_photos: 0 })).error, /after photo/)
  assert.match((await actions.registerPracticeWarranty({ ...WARRANTY, warranty_consent: false })).error, /agreement/)
  assert.equal(db.tables.contractor_onboarding.length, 0, 'not Qualified before the last step')
  const last = await actions.registerPracticeWarranty(WARRANTY)
  assert.equal(last.ok, true, last.error)
  assert.equal(last.qualified, true, 'the practice warranty is the last step: no quiz')
  assert.equal(last.message, 'You’re Qualified!')
  const warranty = db.tables.contractor_onboarding_steps.find((s) => s.step === 'warranty')
  assert.deepEqual(warranty.data, { orderNumber: 'PRACTICE-1001', projectType: 'RV Roof', before: 2, after: 1, rating: 5 }, 'the owner’s name and email are not kept')
  const row = db.tables.contractor_onboarding[0]
  assert.ok(row.qualified_at)
  assert.equal(row.qualified_by, 'onboarding')
  assert.equal(db.tables.contractor_onboarding_steps.length, 4, 'page, kit, order and warranty')
  assert.ok(db.tables.contractor_activity.some((a) => /Qualified Crazy Seal contractor/.test(a.summary)), 'the company’s Activity says so')

  // Practicing the warranty again changes nothing and qualifies nobody twice.
  const again = await actions.registerPracticeWarranty(WARRANTY)
  assert.equal(again.qualified, false)
  assert.equal(db.tables.contractor_activity.filter((a) => a.entity_id === 'qualified').length, 1)
  nothingReal(db)
})

test('a team member does the steps their role allows; a sales rep can’t place the practice order', async () => {
  const at = '2026-12-08T00:00:00Z'
  const done = (step, data = {}) => ({ contractor_id: US, step, completed_at: at, completed_by: 'pro-owner', completed_by_name: 'Chase', data })
  const db = await world({ as: 'pro-rep', tables: { contractor_onboarding_steps: [done('page')] } })
  assert.equal((await actions.savePracticeKit(KIT)).ok, true, 'a sales rep builds kits')
  const order = await actions.placePracticeOrder()
  assert.equal(order.ok, false)
  assert.match(order.error, /role/)
  assert.equal(db.tables.contractor_onboarding_steps.some((s) => s.step === 'order'), false)

  // Operations can order and file warranties, and it counts for the whole company.
  globalThis.__cs.cookies.set('cs_pro_session', await createSession('pro-ops'))
  assert.equal((await actions.placePracticeOrder()).ok, true)
  assert.equal(db.tables.contractor_onboarding_steps.find((s) => s.step === 'order').completed_by_name, 'Olive Ops')
  nothingReal(db)
})

test('staff in View as can open practice but nothing they do counts', async () => {
  const db = await world({ as: null })
  db.tables.staff.push({ id: 'staff-dev', auth_user_id: 'auth-dev', name: 'Dana Dev', email: 'dana@crazyseal.com', role: 'developer', is_active: true })
  globalThis.__cs.staffUserId = 'auth-dev'
  const me = await getPortalAdmin()
  assert.ok(await startViewAs(me, { contractorId: US }), 'the view starts')
  for (const [name, run] of [
    ['page', () => actions.confirmOnboardingStep('page')],
    ['kit', () => actions.savePracticeKit(KIT)],
    ['order', () => actions.placePracticeOrder()],
    ['warranty', () => actions.registerPracticeWarranty(WARRANTY)],
  ]) {
    const r = await run()
    assert.equal(r.ok, false, name)
    assert.match(r.error, /viewing as/i, name)
  }
  assert.equal(db.tables.contractor_onboarding_steps.length, 0)
  assert.equal(db.tables.contractor_onboarding.length, 0)
  nothingReal(db)
})

test('with a welcome video, watching it is the first step', async () => {
  const db = await world({ video: { url: 'https://vimeo.com/937517485', title: 'Welcome' } })
  assert.match((await actions.confirmOnboardingStep('page')).error, /watch the welcome video/i)
  assert.equal((await actions.confirmOnboardingStep('video')).ok, true)
  assert.equal((await actions.confirmOnboardingStep('page')).ok, true)
  assert.deepEqual(db.tables.contractor_onboarding_steps.map((s) => s.step), ['video', 'page'])
})

test('before 065 the steps answer “not switched on yet” and write nothing', async () => {
  const db = await world()
  db.hooks.before.push(({ table, query }) => {
    if (table === 'contractor_onboarding' || table === 'contractor_onboarding_steps') query.failWith = { code: 'PGRST205', message: `Could not find the table 'public.${table}' in the schema cache` }
  })
  const r = await actions.confirmOnboardingStep('page')
  assert.equal(r.ok, false)
  assert.match(r.error, /isn’t switched on yet/)
  assert.equal((await readOnboarding(US)).available, false)
  assert.equal(db.tables.contractor_activity.length, 0)
})

// ─── staff ───

test('staff mark a contractor Qualified and take it away; taking it away restarts the steps', async () => {
  const db = await world({ as: null, tables: { contractor_onboarding_steps: [{ contractor_id: US, step: 'page', completed_at: '2026-12-08T00:00:00Z', completed_by: null, completed_by_name: 'Chase', data: {} }] } })
  db.tables.staff.push({ id: 'staff-rep', auth_user_id: 'auth-rep', name: 'Amber Zep', email: 'amber@crazyseal.com', role: 'sales_rep', is_active: true })
  // Sales reps get Contractors (as the role matrix now gives Mike and Amber).
  db.tables.admin_role_permissions.push({ role: 'sales_rep', section: 'contractors', allowed: true })
  globalThis.__cs.staffUserId = 'auth-rep'

  assert.deepEqual(await admin.setContractorQualified(US, true, 'First order by phone'), { ok: true, message: 'Marked Qualified' })
  const row = db.tables.contractor_onboarding[0]
  assert.equal(row.qualified_by, 'amber@crazyseal.com')
  assert.equal(row.note, 'First order by phone')
  assert.ok(db.tables.pricing_log.some((l) => l.subject === 'contractor' && /marked Qualified/.test(l.summary)), 'in the Pricing change log')
  assert.ok(db.tables.contractor_activity.some((a) => /Amber \(Crazy Seal\) marked Roadside RV Repair Qualified/.test(a.summary)), 'in their Activity')
  assert.ok(db.tables.pricing_log.some((l) => /First order by phone/.test(l.summary)), 'the reason is in the Pricing change log')
  assert.ok(!db.tables.contractor_activity.some((a) => /First order by phone/.test(a.summary)), 'but not in the Activity the contractor reads')

  assert.deepEqual(await admin.setContractorQualified(US, false), { ok: true, message: 'Qualified taken away' })
  assert.equal(db.tables.contractor_onboarding[0].qualified_at, null)
  assert.equal(db.tables.contractor_onboarding[0].note, 'First order by phone', 'no new reason: the last one stays')
  assert.equal(db.tables.contractor_onboarding_steps.length, 0, 'they start getting started again')

  // With "Admins only" on for tiers and terms, a sales rep can't change Qualified either.
  db.tables.pricing_settings[0].account_terms_admin_only = true
  const refused = await admin.setContractorQualified(US, true)
  assert.equal(refused.ok, false)
  assert.match(refused.error, /Only an Admin/)
})

test('Needs Qualified is saved as a clean list and logged; it can’t name the public discounts', async () => {
  const db = await world({ as: null })
  db.tables.staff.push({ id: 'staff-admin', auth_user_id: 'auth-admin', name: 'Sam Admin', email: 'sam@crazyseal.com', role: 'admin', is_active: true })
  globalThis.__cs.staffUserId = 'auth-admin'
  assert.deepEqual(await admin.saveQualifiedDiscounts(['tier', 'offer']), { ok: true, message: 'Saved.' }, 'nobody here has a tier, so nobody keeps one')
  assert.deepEqual(db.tables.pricing_settings[0].qualified_discounts, ['tier'])
  assert.ok(db.tables.pricing_log.some((l) => /Needs Qualified: assigned contractor tier/.test(l.summary)))
  assert.deepEqual(await admin.saveQualifiedDiscounts(['tier']), { ok: true, message: 'No changes' })
})

// ─── pricing ───

test('a quote leaves out a picked discount until the contractor is Qualified, then includes it', async () => {
  const db = await world({ as: null, settings: { qualified_discounts: ['tier'] } })
  db.tables.contractors[0].pricing_tier_id = TIER
  const contractor = { id: US, pricing_tier_id: TIER, payment_terms: 'card', rep_id: null, shopify_customer_ids: [] }
  const make = () =>
    createQuote({ audience: 'contractor', source: 'portal', inputs: KIT.inputs, buyer: { name: 'Chase', email: 'chase@roadsiderv.com', shipTo: KIT.shipTo }, contractor }, 'test')

  const locked = await make()
  assert.notEqual(locked.tier_name, 'Military 20%', 'the tier waits for Qualified')
  assert.equal(locked.discount_pct, 10, 'the sale everyone gets still applies')
  assert.deepEqual(db.tables.quote_events.find((e) => e.quote_id === locked.id && e.kind === 'created').data.locked, ['tier'], 'the quote’s history says what was left out')

  db.tables.contractor_onboarding.push({ contractor_id: US, qualified_at: new Date().toISOString(), qualified_by: 'onboarding' })
  const open = await make()
  assert.equal(open.tier_name, 'Military 20%')
  assert.equal(open.discount_pct, 20)
  assert.ok(open.total < locked.total)
})

test('with nothing picked, prices are exactly as before, and Qualified isn’t even read', async () => {
  const db = await world({ as: null })
  db.hooks.before.push(({ table, query }) => {
    if (table === 'contractor_onboarding') query.failWith = { code: '08006', message: 'fake: the onboarding table is unreachable' }
  })
  const contractor = { id: US, pricing_tier_id: TIER, payment_terms: 'card', rep_id: null, shopify_customer_ids: [] }
  const q = await createQuote({ audience: 'contractor', source: 'portal', inputs: KIT.inputs, buyer: { name: 'Chase', email: 'chase@roadsiderv.com', shipTo: KIT.shipTo }, contractor }, 'test')
  assert.equal(q.tier_name, 'Military 20%')
  assert.equal(db.tables.quote_events.find((e) => e.quote_id === q.id && e.kind === 'created').data.locked, undefined)
})

test('a quote priced while its discount was locked can be refreshed early once the contractor is Qualified', async () => {
  const db = await world({ settings: { qualified_discounts: ['tier'] } })
  db.tables.contractors[0].pricing_tier_id = TIER
  const contractor = { id: US, pricing_tier_id: TIER, payment_terms: 'card', rep_id: null, shopify_customer_ids: [] }
  const q = await createQuote({ audience: 'contractor', source: 'portal', inputs: KIT.inputs, buyer: { name: 'Chase', email: 'chase@roadsiderv.com', shipTo: KIT.shipTo }, contractor, createdByProUser: 'pro-owner' }, 'test')
  assert.equal(q.discount_pct, 10)

  const early = await refreshPortalQuote(q.id)
  assert.equal(early.ok, false, 'not Qualified yet: the held price stays')
  assert.match(early.error, /still held/)

  assert.equal(await lockedSincePriced(q), false, 'the quote page offers no early refresh yet')

  db.tables.contractor_onboarding.push({ contractor_id: US, qualified_at: new Date().toISOString(), qualified_by: 'onboarding' })
  const held = db.tables.quotes.find((x) => x.id === q.id)
  assert.equal(await lockedSincePriced(held), true)
  const preview = await earlyRefreshTotal(held)
  assert.ok(preview != null && preview < held.total, 'the page shows the lower price the refresh gives')
  const refreshed = await refreshPortalQuote(q.id)
  assert.equal(refreshed.ok, true, refreshed.error)
  assert.match(refreshed.message, /contractor discount/)
  const now = db.tables.quotes.find((x) => x.id === q.id)
  assert.equal(now.tier_name, 'Military 20%')
  assert.equal(now.revision, q.revision + 1)

  const again = await refreshPortalQuote(q.id)
  assert.equal(again.ok, false, 'priced with the tier now: no second early refresh')
  nothingRealBeyondQuotes(db)
})

test('moving from an automatic company carries the steps and Qualified to the real contractor', async () => {
  const AUTO = '55555555-5555-4555-8555-555555555555'
  const at = '2026-12-08T00:00:00Z'
  const db = await world({
    as: null,
    tables: {
      contractor_onboarding: [{ contractor_id: AUTO, qualified_at: at, qualified_by: 'onboarding', discounts_kept_at: at, discounts_kept_by: 'already_had' }],
      contractor_onboarding_steps: [
        { contractor_id: AUTO, step: 'video', completed_at: at, completed_by: 'pro-owner', completed_by_name: 'Chase', data: {} },
        { contractor_id: AUTO, step: 'page', completed_at: at, completed_by: 'pro-owner', completed_by_name: 'Chase', data: {} },
        { contractor_id: US, step: 'video', completed_at: '2026-12-01T00:00:00Z', completed_by: 'pro-rep', completed_by_name: 'Riley', data: {} },
      ],
    },
  })
  db.unique.contractor_onboarding_steps = [['contractor_id', 'step']]
  await carryOnboarding(await snapshotOnboarding(AUTO), US)
  const real = db.tables.contractor_onboarding_steps.filter((s) => s.contractor_id === US)
  assert.deepEqual(real.map((s) => s.step).sort(), ['page', 'video'])
  assert.equal(real.find((s) => s.step === 'video').completed_by_name, 'Riley', 'a step the real company already had stays as it was')
  const head = db.tables.contractor_onboarding.find((r) => r.contractor_id === US)
  assert.equal(head.qualified_at, at)
  assert.equal(head.qualified_by, 'onboarding')
  assert.equal(head.discounts_kept_at, at, 'keeping their discounts comes along too')

  // Nothing to carry: nothing changes.
  assert.equal(await snapshotOnboarding('66666666-6666-4666-8666-666666666666'), null)
  await carryOnboarding(null, US)
  assert.equal(db.tables.contractor_onboarding_steps.filter((s) => s.contractor_id === US).length, 2)
})

test('a locked tier smaller than the live offer records nothing, and an early refresh that wouldn’t lower the price is refused', async () => {
  const db = await world({ settings: { qualified_discounts: ['tier'] } })
  db.tables.contractors[0].pricing_tier_id = TIER
  const contractor = { id: US, pricing_tier_id: TIER, payment_terms: 'card', rep_id: null, shopify_customer_ids: [] }
  const make = () => createQuote({ audience: 'contractor', source: 'portal', inputs: KIT.inputs, buyer: { name: 'Chase', email: 'chase@roadsiderv.com', shipTo: KIT.shipTo }, contractor, createdByProUser: 'pro-owner' }, 'test')

  // A 5% tier never beats the 10% sale: the quote records no locked discount, so no early refresh.
  db.tables.pricing_tiers[0].discount_pct = 5
  const small = await make()
  assert.equal(db.tables.quote_events.find((e) => e.quote_id === small.id && e.kind === 'created').data.locked, undefined)

  // A 20% tier does: locked is recorded. Then the tier is switched off before they qualify.
  db.tables.pricing_tiers[0].discount_pct = 20
  const big = await make()
  assert.deepEqual(db.tables.quote_events.find((e) => e.quote_id === big.id && e.kind === 'created').data.locked, ['tier'])
  db.tables.pricing_tiers[0].active = false
  db.tables.contractor_onboarding.push({ contractor_id: US, qualified_at: new Date().toISOString(), qualified_by: 'onboarding' })
  const bigNow = db.tables.quotes.find((x) => x.id === big.id)
  assert.equal(await earlyRefreshTotal(bigNow), null, 'the quote page doesn’t offer a refresh that wouldn’t lower it')
  const refused = await refreshPortalQuote(big.id)
  assert.equal(refused.ok, false)
  assert.match(refused.error, /wouldn’t lower this price/)
  assert.equal(db.tables.quotes.find((x) => x.id === big.id).revision, big.revision, 'the held price stays as it was')
})

test('re-saving the practice kit keeps the practice order in step; Finish qualifies when every step is done but Qualified didn’t save', async () => {
  const at = '2026-12-08T00:00:00Z'
  const done = (step, data = {}) => ({ contractor_id: US, step, completed_at: at, completed_by: 'pro-owner', completed_by_name: 'Chase', data })
  const db = await world({ tables: { contractor_onboarding_steps: [done('page'), done('quote', {}), done('order', { number: 'PRACTICE-1001', total: 1, summary: 'old' })] } })
  assert.equal((await actions.savePracticeKit(KIT)).ok, true)
  const order = db.tables.contractor_onboarding_steps.find((s) => s.step === 'order')
  const kit = db.tables.contractor_onboarding_steps.find((s) => s.step === 'quote')
  assert.equal(order.data.total, kit.data.total, 'the order is the kit as saved now')
  assert.equal(kit.completed_at, at, 'practising again keeps when the step was first done')
  assert.equal(kit.completed_by_name, 'Chase', 'and who did it')

  db.tables.contractor_onboarding_steps.push(done('warranty'))
  db.tables.contractor_onboarding.push({ contractor_id: US, qualified_at: null, qualified_by: null, note: 'Took it away: wrong company' })
  assert.equal(db.tables.contractor_onboarding[0].qualified_at, null, 'every step is done, but Qualified was never written')
  const finished = await actions.finishOnboarding()
  assert.equal(finished.ok, true, finished.error)
  assert.equal(finished.qualified, true)
  assert.ok(db.tables.contractor_onboarding[0].qualified_at)
  assert.equal(db.tables.contractor_onboarding[0].note, 'Took it away: wrong company', 'staff’s last note stays when they qualify on their own')
})

test('when the welcome video can’t be read, a step waits rather than skipping the video', async () => {
  const db = await world({ video: { url: 'https://vimeo.com/937517485', title: 'Welcome' } })
  db.hooks.before.push(({ table, query }) => {
    if (table === 'accelerator_program') query.failWith = { code: '08006', message: 'fake: lost the connection' }
  })
  const r = await actions.confirmOnboardingStep('page')
  assert.equal(r.ok, false)
  assert.match(r.error, /Try again/)
  assert.equal(db.tables.contractor_onboarding_steps.length, 0)
  const f = await actions.finishOnboarding()
  assert.equal(f.ok, false)
  assert.equal(db.tables.contractor_onboarding.length, 0, 'nobody qualifies without knowing whether the video is a step')
})

test('the Contractors list reads each contractor’s Qualified and steps', async () => {
  const at = '2026-12-08T00:00:00Z'
  await world({
    as: null,
    tables: {
      contractor_onboarding: [{ contractor_id: US, qualified_at: at, qualified_by: 'onboarding' }, { contractor_id: 'someone-else', qualified_at: at, qualified_by: 'x' }],
      contractor_onboarding_steps: ['page', 'quote', 'marketing', 'quiz'].map((step, i) => ({ contractor_id: US, step, completed_at: `2026-12-0${i + 1}T00:00:00Z`, completed_by: null, completed_by_name: null, data: {} })),
    },
  })
  const { available, byId } = await onboardingSummaries([US])
  assert.equal(available, true)
  assert.deepEqual(byId.get(US), { qualifiedAt: at, qualifiedBy: 'onboarding', steps: 2, lastStepAt: '2026-12-02T00:00:00Z' }, 'old step names (marketing, quiz) don’t count')
  assert.equal(byId.has('someone-else'), false, 'only the contractors asked for')
})

test('taking Qualified away fails loudly, and leaves them Qualified, when their steps can’t be cleared', async () => {
  const db = await world({ as: null, tables: { contractor_onboarding: [{ contractor_id: US, qualified_at: '2026-12-08T00:00:00Z', qualified_by: 'onboarding' }] } })
  db.tables.staff.push({ id: 'staff-admin', auth_user_id: 'auth-admin', name: 'Sam Admin', email: 'sam@crazyseal.com', role: 'admin', is_active: true })
  globalThis.__cs.staffUserId = 'auth-admin'
  db.hooks.before.push(({ table, op, query }) => {
    if (table === 'contractor_onboarding_steps' && op === 'delete') query.failWith = { code: '08006', message: 'fake: lost the connection' }
  })
  const r = await admin.setContractorQualified(US, false)
  assert.equal(r.ok, false)
  assert.ok(db.tables.contractor_onboarding[0].qualified_at, 'still Qualified')
})

// ─── contractors who already get a discount keep it (the user, 2026-12-10) ───

const OTHER = '77777777-7777-4777-8777-777777777777'
const THIRD = '88888888-8888-4888-8888-888888888888'
const contractorRow = (id, extra = {}) => ({ id, name: id, company: `Company ${id.slice(0, 4)}`, company_name: null, email: null, phone: null, status: 'active', pricing_tier_id: null, payment_terms: 'card', rep_id: null, shopify_customer_ids: [], ...extra })
const signInAdmin = (db) => {
  db.tables.staff.push({ id: 'staff-admin', auth_user_id: 'auth-admin', name: 'Sam Admin', email: 'sam@crazyseal.com', role: 'admin', is_active: true })
  globalThis.__cs.staffUserId = 'auth-admin'
}

test('ticking the tier keeps it for the contractors who already have it; they still get started, and new ones wait', async () => {
  const db = await world({ as: null })
  db.tables.contractors[0].pricing_tier_id = TIER
  db.tables.contractors.push(contractorRow(OTHER))
  signInAdmin(db)

  const saved = await admin.saveQualifiedDiscounts(['tier'])
  assert.deepEqual(saved, { ok: true, message: 'Saved. 1 contractor who already gets it keeps their discounts.' })
  const kept = db.tables.contractor_onboarding.find((r) => r.contractor_id === US)
  assert.ok(kept.discounts_kept_at)
  assert.equal(kept.discounts_kept_by, 'already_had')
  assert.equal(kept.qualified_at ?? null, null, 'not Qualified: they still go through getting started')
  assert.equal(db.tables.contractor_onboarding.some((r) => r.contractor_id === OTHER), false, 'no tier, nothing to keep')
  assert.ok(db.tables.pricing_log.some((l) => /1 contractor who already gets it keeps their discounts/.test(l.summary)))

  // Their quote still gets the tier.
  const contractor = { id: US, pricing_tier_id: TIER, payment_terms: 'card', rep_id: null, shopify_customer_ids: [] }
  const q = await createQuote({ audience: 'contractor', source: 'portal', inputs: KIT.inputs, buyer: { name: 'Chase', email: 'chase@roadsiderv.com', shipTo: KIT.shipTo }, contractor }, 'test')
  assert.equal(q.tier_name, 'Military 20%')
  assert.equal(db.tables.quote_events.find((e) => e.quote_id === q.id && e.kind === 'created').data.locked, undefined)

  // A tier given after the tick waits for Qualified.
  db.tables.contractors[1].pricing_tier_id = TIER
  const later = await createQuote({ audience: 'contractor', source: 'portal', inputs: KIT.inputs, buyer: { name: 'Pat', email: 'pat@example.com', shipTo: KIT.shipTo }, contractor: { ...contractor, id: OTHER } }, 'test')
  assert.notEqual(later.tier_name, 'Military 20%')

  // The portal: steps as usual, no locked note, and a line that their discounts apply.
  const view = buildOnboardingView({
    record: { available: true, qualifiedAt: null, qualifiedBy: null, note: null, discountsKeptAt: kept.discounts_kept_at, discountsKeptBy: 'already_had', updatedAt: null, updatedBy: null, steps: {} },
    video: null, gated: ['tier'], role: 'owner', tierId: TIER, orderCount: 0, jobLevels: [], tiers: db.tables.pricing_tiers, offerPct: 10, viewAs: false,
  })
  assert.equal(view.discountsKept, true)
  assert.deepEqual(view.locked, [])
  assert.equal(view.next, 'page', 'getting started is still theirs to do')

  // Ticking another box later leaves the ones already kept as they were.
  const first = kept.discounts_kept_at
  assert.equal((await admin.saveQualifiedDiscounts(['jobs', 'tier'])).ok, true)
  assert.equal(db.tables.contractor_onboarding.find((r) => r.contractor_id === US).discounts_kept_at, first)
  nothingRealBeyondQuotes(db)
})

test('ticking order-count discounts keeps them for the contractors who reach a level, counted as quotes count them', async () => {
  const db = await world({ as: null, settings: { job_discounts: [{ minOrders: 3, pct: 20 }] } })
  const order = (n, customer, extra = {}) => ({ shopify_id: `o-${customer}-${n}`, customer_shopify_id: customer, deleted_at: null, cancelled_at: null, test: false, ...extra })
  db.tables.contractors[0].shopify_customer_ids = ['cust-us']
  db.tables.contractors.push(contractorRow(OTHER, { shopify_customer_ids: ['cust-other'] }), contractorRow(THIRD))
  // A member of THIRD saved a Shopify customer that isn't theirs (not verified): it doesn't count, though it has orders.
  db.tables.pro_users.push({ id: 'pro-third', email: 'third@example.com', display_name: 'T', shopify_customer_id: 'cust-third' })
  db.tables.contractor_members.push({ pro_user_id: 'pro-third', contractor_id: THIRD, role: 'owner', status: 'active' })
  db.tables.shopify_customers.push({ shopify_id: 'cust-third', email: 'someone-else@example.com', verified_email: false, deleted_at: null })
  db.tables.shopify_orders.push(
    order(1, 'cust-us'), order(2, 'cust-us'), order(3, 'cust-us'),
    order(1, 'cust-other'), order(2, 'cust-other'), order(3, 'cust-other', { cancelled_at: '2026-12-01T00:00:00Z' }),
    order(1, 'cust-third'), order(2, 'cust-third'), order(3, 'cust-third'), order(4, 'cust-third'),
  )
  assert.deepEqual(await contractorsWithDiscount(['jobs'], { jobLevels: [{ minOrders: 3, pct: 20 }], tiers: [] }), [US], 'three orders; a cancelled one and an unverified customer don’t count')
  // A member's own verified Shopify customer, found by their email (not linked, not saved on the account), counts as quotes count it.
  db.tables.shopify_customers.push({ shopify_id: 'cust-third-own', email: 'third@example.com', verified_email: true, deleted_at: null })
  db.tables.shopify_orders.push(order(1, 'cust-third-own'), order(2, 'cust-third-own'), order(3, 'cust-third-own'))
  assert.deepEqual((await contractorsWithDiscount(['jobs'], { jobLevels: [{ minOrders: 3, pct: 20 }], tiers: [] })).sort(), [US, THIRD].sort(), 'orders through a member’s verified email count')
  db.tables.shopify_orders.splice(-3, 3)
  signInAdmin(db)
  assert.equal((await admin.saveQualifiedDiscounts(['jobs'])).message, 'Saved. 1 contractor who already gets it keeps their discounts.')
  assert.deepEqual(db.tables.contractor_onboarding.map((r) => r.contractor_id), [US])
})

test('when the check of who already has a discount fails, the tick isn’t saved', async () => {
  const db = await world({ as: null })
  signInAdmin(db)
  db.hooks.before.push(({ table, query }) => {
    if (table === 'contractors' && query.op === 'select' && query.rangeArgs) query.failWith = { code: '08006', message: 'fake: lost the connection' }
  })
  const r = await admin.saveQualifiedDiscounts(['tier'])
  assert.equal(r.ok, false)
  assert.match(r.error, /nothing was changed/)
  assert.deepEqual(db.tables.pricing_settings[0].qualified_discounts, [])
})

test('staff keep one contractor’s discounts while they get started, or stop; the reason stays with staff', async () => {
  const db = await world({ as: null, settings: { qualified_discounts: ['tier'] } })
  db.tables.contractors[0].pricing_tier_id = TIER
  signInAdmin(db)
  assert.deepEqual(await admin.setDiscountsKept(US, true, 'Long-time dealer, linked late'), { ok: true, message: 'Their discounts apply now' })
  const keptAt = db.tables.contractor_onboarding[0].discounts_kept_at
  const row = db.tables.contractor_onboarding[0]
  assert.ok(row.discounts_kept_at)
  assert.equal(row.discounts_kept_by, 'sam@crazyseal.com')
  assert.equal(row.qualified_at ?? null, null)
  assert.ok(db.tables.pricing_log.some((l) => /keeps their discounts/.test(l.summary) && /linked late/.test(l.summary)))
  assert.ok(db.tables.contractor_activity.some((a) => /discounts apply while getting started/.test(a.summary)))
  assert.ok(!db.tables.contractor_activity.some((a) => /linked late/.test(a.summary)), 'the contractor never sees staff’s reason')
  const contractor = { id: US, pricing_tier_id: TIER, payment_terms: 'card', rep_id: null, shopify_customer_ids: [] }
  const q = await createQuote({ audience: 'contractor', source: 'portal', inputs: KIT.inputs, buyer: { name: 'Chase', email: 'chase@roadsiderv.com', shipTo: KIT.shipTo }, contractor }, 'test')
  assert.equal(q.tier_name, 'Military 20%')

  assert.deepEqual(await admin.setDiscountsKept(US, false), { ok: true, message: 'Their discounts wait for Qualified' })
  assert.equal(db.tables.contractor_onboarding[0].discounts_kept_at, null)
  assert.equal(db.tables.contractor_onboarding[0].note, 'Long-time dealer, linked late', 'no new reason: the last one stays')

  // Kept by hand, then Pricing ticks a discount they already get: they're re-marked as having had it (same date),
  // so nobody can take it away. Nobody is held back.
  assert.equal((await admin.setDiscountsKept(US, true)).ok, true)
  const manual = db.tables.contractor_onboarding[0].discounts_kept_at
  assert.ok(manual && manual !== keptAt)
  db.tables.pricing_settings[0].qualified_discounts = ['jobs']
  assert.equal((await admin.saveQualifiedDiscounts(['jobs', 'tier'])).message, 'Saved.')
  assert.equal(db.tables.contractor_onboarding[0].discounts_kept_by, 'already_had')
  assert.equal(db.tables.contractor_onboarding[0].discounts_kept_at, manual)
  const held = await admin.setDiscountsKept(US, false)
  assert.equal(held.ok, false)
  assert.match(held.error, /keep it/)
  assert.ok(db.tables.contractor_onboarding[0].discounts_kept_at)
  db.tables.pricing_settings[0].account_terms_admin_only = true
  db.tables.staff[0].role = 'sales_rep'
  db.tables.admin_role_permissions.push({ role: 'sales_rep', section: 'contractors', allowed: true })
  clearAdminCache()
  const refused = await admin.setDiscountsKept(US, true)
  assert.equal(refused.ok, false)
  assert.match(refused.error, /Only an Admin/)
})

test('the staff sync moves an account off its automatic company with its onboarding, though the release deletes it', async () => {
  const AUTO = '55555555-5555-4555-8555-555555555555'
  const REAL = '99999999-9999-4999-8999-999999999999'
  const at = '2026-12-08T00:00:00Z'
  const db = await world({
    as: null,
    tables: {
      pro_users: [{ id: 'pro-solo', email: 'solo@example.com', display_name: 'Sam Solo', shopify_customer_id: null, password_hash: null }],
      contractors: [contractorRow(AUTO, { import_key: 'auto:pro-solo', email: 'solo@example.com' }), contractorRow(REAL, { email: 'solo@example.com' })],
      contractor_members: [{ pro_user_id: 'pro-solo', contractor_id: AUTO, role: 'owner', status: 'active' }],
      contractor_member_removals: [],
      pro_magic_links: [{ id: 1, email: 'solo@example.com', used_at: at }],
      contractor_onboarding: [{ contractor_id: AUTO, qualified_at: at, qualified_by: 'onboarding', discounts_kept_at: null, discounts_kept_by: null }],
      contractor_onboarding_steps: ['video', 'page'].map((step) => ({ contractor_id: AUTO, step, completed_at: at, completed_by: 'pro-solo', completed_by_name: 'Sam Solo', data: {} })),
    },
  })
  // As in Postgres (051 and 065): releasing deletes the automatic company, and its onboarding with it.
  db.functions.release_auto_company = ({ p_user }, fake) => {
    const member = fake.rows('contractor_members').find((m) => m.pro_user_id === p_user)
    if (!member) return true
    const id = member.contractor_id
    for (const table of ['contractor_members', 'contractor_onboarding', 'contractor_onboarding_steps', 'contractors']) {
      const rows = fake.rows(table)
      for (let i = rows.length - 1; i >= 0; i--) if ((table === 'contractors' ? rows[i].id : rows[i].contractor_id) === id) rows.splice(i, 1)
    }
    return true
  }
  db.functions.claim_contractor_owner = ({ p_user, p_contractor }, fake) => {
    fake.rows('contractor_members').push({ pro_user_id: p_user, contractor_id: p_contractor, role: 'owner', status: 'active' })
    return 'linked'
  }
  const report = await syncProAccounts('Sam Admin')
  assert.deepEqual(report.linked.map((l) => l.contractorId), [REAL])
  assert.equal(db.tables.contractors.some((c) => c.id === AUTO), false, 'the automatic company is gone')
  assert.deepEqual(db.tables.contractor_onboarding_steps.filter((r) => r.contractor_id === REAL).map((r) => r.step).sort(), ['page', 'video'])
  assert.equal(db.tables.contractor_onboarding.find((r) => r.contractor_id === REAL)?.qualified_at, at, 'Qualified came along')
})

test('a quote priced while its discount was locked can be refreshed early once Pricing unticks it; pages skip the Qualified read when nothing is ticked', async () => {
  const db = await world({ settings: { qualified_discounts: ['tier'] } })
  db.tables.contractors[0].pricing_tier_id = TIER
  const contractor = { id: US, pricing_tier_id: TIER, payment_terms: 'card', rep_id: null, shopify_customer_ids: [] }
  const q = await createQuote({ audience: 'contractor', source: 'portal', inputs: KIT.inputs, buyer: { name: 'Chase', email: 'chase@roadsiderv.com', shipTo: KIT.shipTo }, contractor, createdByProUser: 'pro-owner' }, 'test')
  assert.equal(await lockedSincePriced(q), false, 'still ticked and not Qualified')
  db.tables.pricing_settings[0].qualified_discounts = []
  assert.equal(await lockedSincePriced(q), true, 'unticked: the discount applies to them again')

  db.hooks.before.push(({ table, query }) => {
    if (table === 'contractor_onboarding') query.failWith = { code: '08006', message: 'fake: should not be read' }
  })
  assert.equal(await unlockedIfGated(US, Promise.resolve({ qualified_discounts: [] })), true, 'nothing ticked: no read')
  assert.equal(await unlockedIfGated(US, Promise.resolve({ qualified_discounts: ['tier'] })), false, 'ticked: read (and a failed read is locked)')
})
