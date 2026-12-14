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
const { readOnboarding, onboardingSummaries, unlockedIfGated, qualifiedCount } = await import('@/lib/onboarding/data')
const { contractorsWithDiscount } = await import('@/lib/onboarding/keep')
const { buildOnboardingView, loadOnboardingView } = await import('@/lib/onboarding/view')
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
const intro = await import('@/lib/onboarding/intro')
const { onboardingHold } = await import('@/lib/onboarding/hold')
const { requirePortal, requireAccount } = await import('@/lib/contractor/guard')
const { isDemoContractor } = await import('@/lib/contractor/demo')
const { getViewerState } = await import('@/lib/contractor/viewer')

const US = '11111111-1111-4111-8111-111111111111'
/** The welcome video, as Admin > Contractors > Training saves it: an uploaded file and its length. */
const VIDEO = { url: 'https://media.crazyseal.com/site-assets/training/intro-video/welcome.mp4', title: 'Welcome', duration: 100 }
const ago = (seconds) => new Date(Date.now() - seconds * 1000).toISOString()
const signedIn = async () => (await getViewerState()).viewer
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
      contractor_intro_views: [],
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
/** A redirect() thrown by a guard: where it sends them, or null when it let them through. */
const redirected = async (fn) => {
  try {
    await fn()
    return null
  } catch (err) {
    if (err?.redirectTo) return err.redirectTo
    throw err
  }
}
/** The portal page being asked for, as src/proxy.ts passes it on. */
const asking = (path) => globalThis.__cs.headers.set('x-cs-portal-path', path)
/** A real Crazy Seal order by the owner's verified Shopify customer. */
const REAL_ORDER = {
  shopify_customers: [{ shopify_id: 'cust-1', email: 'chase@roadsiderv.com', verified_email: true, deleted_at: null }],
  shopify_orders: [{ shopify_id: 'ord-1', customer_shopify_id: 'cust-1', deleted_at: null, cancelled_at: null, test: false }],
}

// ─── the rules, plain ───

test('four steps in order: build a quote, order it, register its warranty, see your branding; the video isn’t a step', () => {
  assert.deepEqual(steps.requiredSteps(), ['quote', 'order', 'warranty', 'page'], 'the user’s order of 2026-12-14')
  assert.deepEqual([...steps.ONBOARDING_STEPS], ['quote', 'order', 'warranty', 'page'])
  assert.equal(steps.isOnboardingStep('video'), false, 'the welcome video is the introduction now, not a step')
  assert.equal(steps.isOnboardingStep('marketing'), false, 'marketing isn’t a step any more')
  assert.equal(steps.STEP_INFO.quote.title, 'Build a quote')
  assert.equal(steps.STEP_INFO.page.title, 'See your branding')
  const now = { at: '2026-12-08', byName: 'Chase' }
  assert.equal(steps.nextStep({}), 'quote')
  assert.equal(steps.stepOpen('quote', {}), true)
  assert.equal(steps.stepOpen('order', {}), false)
  assert.equal(steps.stepOpen('page', { quote: now, order: now }), false, 'branding comes last')
  assert.equal(steps.stepOpen('page', { quote: now, order: now, warranty: now }), true)
  // A company part-way through under the old order (video, page, quote…) keeps what it did.
  const before = { video: now, page: now, quote: now }
  assert.equal(steps.nextStep(before), 'order')
  assert.equal(steps.stepOpen('page', before), true, 'a step done before can be practised again')
  assert.deepEqual(steps.onboardingProgress(before), { done: 2, total: 4, minutesLeft: 4 }, 'the old video row doesn’t count')
  const all = Object.fromEntries(steps.requiredSteps().map((s) => [s, now]))
  assert.equal(steps.allStepsDone(all), true)
  assert.equal(steps.allStepsDone({ ...before, order: now }), false)
  assert.deepEqual(steps.onboardingProgress({}), { done: 0, total: 4, minutesLeft: 9 })
  assert.deepEqual(steps.onboardingProgress({ marketing: now }), { done: 0, total: 4, minutesLeft: 9 }, 'an old marketing step doesn’t count')
})

test('a held contractor can open Get started and its screens, See your branding, the welcome page, Account and Crazy Curtis; nothing else', () => {
  for (const open of ['/portal/get-started/', '/portal/get-started/quote/', '/portal/get-started/warranty/?x=1', '/portal/customer-view/?practice=1', '/portal/welcome/?next=%2Fportal%2F', '/portal/account/', '/portal/support/', '/portal/support'])
    assert.equal(steps.openWhileHeld(open), true, open)
  for (const shut of ['/portal/', '/portal/orders/', '/portal/quotes/new/', '/portal/training/', '/portal/warranties/', '/portal/get-started/../orders/', '/portal/get-startedx/', '/portal/admin/', '', null])
    assert.equal(steps.openWhileHeld(shut), false, String(shut))
  assert.equal(steps.canDoEveryStep({ role: 'owner' }), true)
  assert.equal(steps.canDoEveryStep({ role: 'member', access: ['quotes', 'warranties', 'prices'] }), false, 'a Team member without ordering')
  assert.equal(steps.canDoEveryStep({ role: 'member', access: ['orders', 'warranties'] }), true, 'ordering brings quotes and prices')
  assert.equal(steps.canDoEveryStep({ role: 'sales_rep' }), false)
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

test('a welcome video is a secure video file (the portal counts what was played); anything else is "coming soon"', () => {
  assert.equal(content.introVideoFile('https://media.crazyseal.com/site-assets/training/intro-video/1-a.mp4'), 'https://media.crazyseal.com/site-assets/training/intro-video/1-a.mp4')
  assert.equal(content.introVideoFile(' https://media.crazyseal.com/a.webm '), 'https://media.crazyseal.com/a.webm')
  for (const bad of ['', 'https://www.youtube.com/watch?v=C5FvTulPDaY', 'https://vimeo.com/937517485', 'http://media.crazyseal.com/a.mp4', 'javascript:alert(1)', 'https://example.com/page', 'https://media.crazyseal.com/a.mov']) assert.equal(content.introVideoFile(bad), null, bad)
  assert.equal(content.normalizeIntroVideo({ url: 'https://example.com/page' }), null)
  assert.equal(content.normalizeIntroVideo({ url: 'https://vimeo.com/937517485' }), null, 'a link the portal can’t count isn’t a welcome video')
  const v = content.normalizeIntroVideo({ url: 'https://media.crazyseal.com/a.mp4', duration: 100.27 })
  assert.equal(v.title, content.INTRO_VIDEO_TITLE)
  assert.equal(v.duration, 100.3)
  assert.equal(content.normalizeIntroVideo({ url: 'https://media.crazyseal.com/a.mp4', duration: 'x' }), null, 'no length: not used, so nobody waits on a quarter that can’t be reached')
  assert.equal(content.normalizeIntroVideo({ url: 'https://media.crazyseal.com/a.mp4' }), null)
  assert.equal(content.introDuration(3), null, 'too short to believe')
  assert.equal(content.introDuration(90000), null, 'too long to believe')
  // Played ranges add up; skipped parts don't count.
  const ranges = (...pairs) => ({ length: pairs.length, start: (i) => pairs[i][0], end: (i) => pairs[i][1] })
  assert.equal(content.playedSeconds(ranges([0, 20], [80, 100])), 40)
  // Ranges from before a reload (Try again) join today's without counting a part twice.
  assert.equal(content.playedSeconds([[0, 30], [10, 40], [35, 50], [90, 100]]), 60)
  assert.deepEqual(content.rangesOf(ranges([0, 5])), [[0, 5]])
  assert.equal(content.playedSeconds(null), 0)
})

test('the portal’s view never carries who saved the video, and mentions a refresh only when a discount needs Qualified', () => {
  const record = { available: true, qualifiedAt: '2026-12-08T00:00:00Z', qualifiedBy: 'onboarding', note: null, updatedAt: null, updatedBy: null, steps: {} }
  const input = { record, hasVideo: true, gated: [], grant: { role: 'owner' }, tierId: null, orderCount: null, jobLevels: [], tiers: [], offerPct: 10, viewAs: false }
  const view = buildOnboardingView(input)
  assert.equal(view.hasVideo, true)
  assert.equal(JSON.stringify(view).includes('staff@crazyseal.com'), false)
  assert.deepEqual(view.steps.map((s) => s.key), ['quote', 'order', 'warranty', 'page'])
  assert.equal(view.gatesDiscounts, false)
  assert.equal(buildOnboardingView({ ...input, gated: ['tier'] }).gatesDiscounts, true)
  // Someone whose access can't do a step is told who can.
  const member = buildOnboardingView({ ...input, grant: { role: 'member', access: ['quotes', 'prices'] }, whoCan: { order: ['Chase Stiver'], warranty: ['Chase Stiver', 'Olive Ops'] } })
  assert.deepEqual(member.steps.find((s) => s.key === 'order').whoCan, ['Chase Stiver'])
  assert.deepEqual(member.steps.find((s) => s.key === 'quote').whoCan, [], 'nothing to ask for a step they can do')
})

// ─── the practice steps ───

test('the owner works through every step in order and the company becomes Qualified, with nothing real made', async () => {
  const db = await world()
  assert.match((await actions.confirmOnboardingStep('page')).error ?? '', /in order/i, 'See your branding comes last')
  assert.match((await actions.confirmOnboardingStep('marketing')).error ?? '', /isn’t done this way/, 'marketing isn’t a step any more')
  assert.match((await actions.confirmOnboardingStep('video')).error ?? '', /isn’t done this way/, 'the video isn’t a step')

  const kit = await actions.savePracticeKit(KIT)
  assert.equal(kit.ok, true, kit.error)
  assert.equal(kit.next, '/portal/get-started/order/')
  assert.equal(kit.message, 'Practice quote saved')
  const saved = db.tables.contractor_onboarding_steps.find((s) => s.step === 'quote')
  assert.equal(saved.data.summary.includes('30'), true)
  assert.ok(saved.data.total > 0, 'priced by the engine')
  assert.ok(saved.data.lines.every((l) => !('unitCost' in l) && !('unit_cost' in l)), 'no costs kept')

  assert.match((await actions.registerPracticeWarranty(WARRANTY)).error ?? '', /in order/i, 'the warranty comes after the order')
  assert.equal((await actions.placePracticeOrder()).ok, true)
  assert.match((await actions.registerPracticeWarranty({ ...WARRANTY, order_number: '4412' })).error, /practice order/)
  assert.match((await actions.registerPracticeWarranty({ ...WARRANTY, warranty_consent: false })).error, /agreement/)
  // No photos: fine in practice (they might not have any yet).
  const warrantyDone = await actions.registerPracticeWarranty({ ...WARRANTY, before_photos: 0, after_photos: undefined })
  assert.equal(warrantyDone.ok, true, warrantyDone.error)
  assert.equal(warrantyDone.qualified, false, 'See your branding is still to do')
  assert.equal(warrantyDone.next, '/portal/customer-view/?practice=1', 'on to the last step')
  const warranty = db.tables.contractor_onboarding_steps.find((s) => s.step === 'warranty')
  assert.deepEqual(warranty.data, { orderNumber: 'PRACTICE-1001', projectType: 'RV Roof', before: 0, after: 0, rating: 5 }, 'the owner’s name and email are not kept')
  assert.equal(db.tables.contractor_onboarding.length, 0, 'not Qualified before the last step')

  const last = await actions.confirmOnboardingStep('page')
  assert.equal(last.ok, true, last.error)
  assert.equal(last.qualified, true, 'See your branding is the last step')
  assert.equal(last.message, 'You’re Qualified!')
  assert.equal(last.next, '/portal/', 'then their regular portal')
  const row = db.tables.contractor_onboarding[0]
  assert.ok(row.qualified_at)
  assert.equal(row.qualified_by, 'onboarding')
  assert.equal(db.tables.contractor_onboarding_steps.length, 4, 'quote, order, warranty and branding')
  assert.ok(db.tables.contractor_activity.some((a) => /Qualified Crazy Seal contractor/.test(a.summary)), 'the company’s Activity says so')

  // Practicing again changes nothing and qualifies nobody twice.
  const again = await actions.registerPracticeWarranty(WARRANTY)
  assert.equal(again.qualified, false)
  assert.equal((await actions.confirmOnboardingStep('page')).qualified, false)
  assert.equal(db.tables.contractor_activity.filter((a) => a.entity_id === 'qualified').length, 1)
  nothingReal(db)
})

test('a company part-way through keeps the steps it did; an old video row changes nothing', async () => {
  const at = '2026-12-08T00:00:00Z'
  const done = (step, data = {}) => ({ contractor_id: US, step, completed_at: at, completed_by: 'pro-owner', completed_by_name: 'Chase', data })
  const db = await world({ tables: { contractor_onboarding_steps: [done('video'), done('page')] } })
  const view = await loadOnboardingView(await signedIn())
  assert.equal(view.next, 'quote')
  assert.deepEqual(view.progress, { done: 1, total: 4, minutesLeft: 7 })
  assert.equal(view.steps.find((s) => s.key === 'page').status, 'done', 'their customer page step still counts')
  assert.equal((await actions.confirmOnboardingStep('page')).ok, true, 'practising a done step again is fine')
  assert.equal((await actions.savePracticeKit(KIT)).ok, true)
  assert.equal((await actions.placePracticeOrder()).ok, true)
  const last = await actions.registerPracticeWarranty(WARRANTY)
  assert.equal(last.qualified, true, 'with branding done before, the warranty finishes it')
  assert.equal(last.next, '/portal/')
  nothingReal(db)
})

test('a team member does the steps their role allows; a sales rep can’t place the practice order', async () => {
  const db = await world({ as: 'pro-rep' })
  assert.equal((await actions.savePracticeKit(KIT)).ok, true, 'a sales rep builds quotes')
  const order = await actions.placePracticeOrder()
  assert.equal(order.ok, false)
  assert.match(order.error, /access/, 'the guard says they don’t have access (wave2/11’s words)')
  assert.equal(db.tables.contractor_onboarding_steps.some((s) => s.step === 'order'), false)
  // Get started tells them who on their team can.
  const view = await loadOnboardingView(await signedIn())
  assert.deepEqual(view.steps.find((s) => s.key === 'order').whoCan, ['Chase Stiver', 'Olive Ops'])
  assert.deepEqual(view.steps.find((s) => s.key === 'quote').whoCan, [])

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

// ─── the welcome page: a quarter of the video, once per person, before the portal ───

test('each person watches a quarter of the welcome video once, before the portal; it’s the introduction, not a step', async () => {
  const db = await world({ video: VIDEO })
  assert.equal(await intro.needsWelcome(await signedIn()), true, 'the owner goes to the welcome page first')
  assert.match((await actions.confirmOnboardingStep('video')).error, /isn’t done this way/, 'no tapping past it')

  // A quarter, not half (the user, 2026-12-14): the player, the bar and the server read one number.
  assert.equal(content.INTRO_WATCH_SHARE, 0.25)
  assert.match((await actions.finishIntroVideo({ watched: 20 })).error, /a quarter/, 'less than a quarter')
  assert.match((await actions.finishIntroVideo({ watched: 6, duration: 10 })).error, /a quarter/, 'the length saved with the video counts, not the player’s')
  assert.equal((await actions.startIntroVideo()).ok, true)
  const soon = await actions.finishIntroVideo({ watched: 26 })
  assert.equal(soon.ok, false, 'a quarter of a 100 s video can’t be played a second after starting it')
  assert.ok(soon.retryIn > 0)
  assert.equal(db.tables.contractor_intro_views[0].done_at ?? null, null)

  db.tables.contractor_intro_views[0].started_at = ago(60)
  const r = await actions.finishIntroVideo({ watched: 26.24 })
  assert.equal(r.ok, true, r.error)
  const row = db.tables.contractor_intro_views.find((v) => v.pro_user_id === 'pro-owner')
  assert.equal(row.outcome, 'watched')
  assert.equal(row.watched_seconds, 26.2)
  assert.equal(row.video_url, VIDEO.url)
  assert.equal(row.contractor_id, US)
  assert.ok(row.done_at)
  assert.equal(await intro.needsWelcome(await signedIn()), false, 'saved: not asked again')
  assert.equal(db.tables.contractor_onboarding_steps.length, 0, 'no getting-started step: Get started starts with Build a quote')
  assert.equal(await intro.afterWelcome(await signedIn(), null), '/portal/get-started/', 'a new contractor goes on to Get started')

  // Each person once: the operations member watches it too.
  globalThis.__cs.cookies.set('cs_pro_session', await createSession('pro-ops'))
  assert.equal(await intro.needsWelcome(await signedIn()), true, 'everyone on the team, once each')
  db.tables.contractor_intro_views.push({ pro_user_id: 'pro-ops', contractor_id: US, started_at: ago(60), done_at: null, outcome: null })
  assert.equal((await actions.finishIntroVideo({ watched: 60 })).ok, true)
  assert.equal(await intro.needsWelcome(await signedIn()), false)
  assert.equal(db.tables.contractor_onboarding_steps.length, 0)
  nothingReal(db)
})

test('in a “New contractor demo”, staff in View as go through it as the new contractor would, all the way to Qualified', async () => {
  const db = await world({ as: null, video: VIDEO })
  // A demo, marked as wave2/11's demo.ts marks one: the company's import_key (its login is on demo.crazyseal.invalid).
  db.tables.contractors[0].import_key = 'demo:dana@crazyseal.com'
  db.tables.pro_users.find((u) => u.id === 'pro-owner').email = 'a1b2c3d4e5-sam@demo.crazyseal.invalid'
  db.tables.staff.push({ id: 'staff-dev', auth_user_id: 'auth-dev', name: 'Dana Dev', email: 'dana@crazyseal.com', role: 'developer', is_active: true })
  globalThis.__cs.staffUserId = 'auth-dev'
  assert.ok(await startViewAs(await getPortalAdmin(), { contractorId: US }))
  const demo = await signedIn()
  assert.ok(demo.viewAs, 'staff, in View as')
  assert.equal(intro.isDemoViewer(demo), true)
  const frame = intro.welcomeFrame(demo)
  assert.equal(frame.demo, true)
  assert.equal(frame.staffView, false, 'not the look-only staff view: it saves, as for the contractor')
  assert.equal(frame.back, '/portal/admin/dealers/view-as/', 'a demo has no admin page: back to where View as started')
  assert.ok(frame.mark, 'the stale-tab guard knows the view')
  assert.equal((await loadOnboardingView(demo)).viewAs, false, 'the getting-started screens act as for the contractor')

  // Intro, then the steps, then the portal.
  assert.equal(await intro.needsWelcome(demo), true, 'the welcome page comes first, as on a real first day')
  assert.equal((await actions.startIntroVideo()).ok, true)
  db.tables.contractor_intro_views[0].started_at = ago(60)
  assert.equal((await actions.finishIntroVideo({ watched: 55 })).ok, true)
  assert.equal(await intro.needsWelcome(await signedIn()), false)
  assert.equal(await onboardingHold(await signedIn()), true, 'then held at Get started, as a new contractor is')
  assert.equal(await intro.afterWelcome(await signedIn(), null), '/portal/get-started/')
  asking('/portal/quotes/')
  assert.equal(await redirected(() => requirePortal('quotes.view')), '/portal/get-started/')
  assert.equal((await actions.savePracticeKit(KIT)).ok, true)
  assert.equal((await actions.placePracticeOrder()).ok, true)
  assert.equal((await actions.registerPracticeWarranty(WARRANTY)).ok, true)
  const last = await actions.confirmOnboardingStep('page')
  assert.equal(last.ok, true, last.error)
  assert.equal(last.qualified, true, 'the demo becomes Qualified')
  assert.equal(await onboardingHold(await signedIn()), false, 'and its portal opens')
  assert.equal(await redirected(() => requirePortal('quotes.view')), null)
  assert.equal((await actions.finishOnboarding()).ok, true)
  nothingReal(db)
  // Admin > Pricing's count of Qualified contractors leaves demos out, and counts the real ones.
  assert.equal(await qualifiedCount(), 0)
  db.tables.contractors.push({ id: 'real-co', name: 'Real Roofing', import_key: 'rv:42', status: 'active' })
  db.tables.contractor_onboarding.push({ contractor_id: 'real-co', qualified_at: '2026-12-08T00:00:00Z', qualified_by: 'onboarding' })
  assert.equal(await qualifiedCount(), 1)
})

test('only the demo company’s own mark makes a demo; a real contractor’s View as never counts, whatever its emails', async () => {
  const db = await world({ as: null, video: VIDEO })
  // A real company whose owner login is a staff-typed placeholder on .invalid: still a real company.
  db.tables.pro_users.find((u) => u.id === 'pro-owner').email = 'placeholder@example.invalid'
  db.tables.contractors[0].email = 'office@example.invalid'
  db.tables.staff.push({ id: 'staff-dev', auth_user_id: 'auth-dev', name: 'Dana Dev', email: 'dana@crazyseal.com', role: 'developer', is_active: true })
  globalThis.__cs.staffUserId = 'auth-dev'
  assert.ok(await startViewAs(await getPortalAdmin(), { contractorId: US }))
  const real = await signedIn()
  assert.equal(intro.isDemoViewer(real), false)
  assert.equal(intro.onboardingCounts(real), false)
  assert.deepEqual({ ...intro.welcomeFrame(real), mark: null }, { back: `/portal/admin/dealers/contractors/${US}/`, staffView: true, demo: false, mark: null })
  assert.equal((await loadOnboardingView(real)).viewAs, true)
  assert.equal(await intro.needsWelcome(real), false, 'staff helping a real contractor are never held on the welcome page')
  assert.match((await actions.finishIntroVideo({ watched: 90 })).error, /viewing as/i)
  assert.match((await actions.confirmOnboardingStep('page')).error, /viewing as/i)
  assert.equal(db.tables.contractor_intro_views.length, 0)
  assert.equal(db.tables.contractor_onboarding_steps.length, 0)
  assert.equal(isDemoContractor({ import_key: 'rv:12' }), false)
  assert.equal(isDemoContractor({ import_key: 'auto:abc' }), false)
  assert.equal(isDemoContractor({ import_key: 'demo:sam@crazyseal.com' }), true)

  // The contractor themself, signed in: no View as frame.
  await world({ video: VIDEO })
  assert.deepEqual(intro.welcomeFrame(await signedIn()), { back: null, staffView: false, demo: false, mark: null })
})

test('a phone that can’t play the video lets them carry on, and watching it later still counts', async () => {
  const db = await world({ video: VIDEO })
  const r = await actions.finishIntroVideo({ couldNotPlay: true })
  assert.equal(r.ok, true, r.error)
  const row = db.tables.contractor_intro_views[0]
  assert.equal(row.outcome, 'could_not_play')
  assert.equal(row.watched_seconds, null)
  assert.equal(await intro.needsWelcome(await signedIn()), false, 'not held back')

  row.started_at = ago(120)
  assert.equal((await actions.finishIntroVideo({ watched: 55 })).ok, true)
  assert.equal(db.tables.contractor_intro_views[0].outcome, 'watched')
  assert.equal(db.tables.contractor_onboarding_steps.length, 0, 'the video is no getting-started step')
})

test('nobody is sent to the welcome page in View as, without a video, before 070 or when the check fails', async () => {
  // No video yet: straight in.
  await world()
  assert.equal(await intro.needsWelcome(await signedIn()), false)

  // Staff in View as: never sent there, and nothing they watch counts.
  let db = await world({ as: null, video: VIDEO })
  db.tables.staff.push({ id: 'staff-dev', auth_user_id: 'auth-dev', name: 'Dana Dev', email: 'dana@crazyseal.com', role: 'developer', is_active: true })
  globalThis.__cs.staffUserId = 'auth-dev'
  assert.ok(await startViewAs(await getPortalAdmin(), { contractorId: US }))
  assert.equal(await intro.needsWelcome(await signedIn()), false)
  assert.equal((await actions.startIntroVideo()).ok, true)
  assert.match((await actions.finishIntroVideo({ watched: 90 })).error, /viewing as/i)
  assert.equal(db.tables.contractor_intro_views.length, 0)
  assert.equal(db.tables.contractor_onboarding_steps.length, 0)

  // Before 070: nobody is sent there, and nothing is saved.
  db = await world({ video: VIDEO })
  db.hooks.before.push(({ table, query }) => {
    if (table === 'contractor_intro_views') query.failWith = { code: 'PGRST205', message: "Could not find the table 'public.contractor_intro_views' in the schema cache" }
  })
  assert.equal(await intro.needsWelcome(await signedIn()), false)
  assert.equal((await actions.finishIntroVideo({ watched: 50 })).ok, true)
  assert.equal(db.tables.contractor_onboarding_steps.length, 0)

  // A read that fails lets them in rather than locking them out.
  db = await world({ video: VIDEO })
  db.hooks.before.push(({ table, query }) => {
    if (table === 'contractor_intro_views') query.failWith = { code: '08006', message: 'fake: lost the connection' }
  })
  assert.equal(await intro.needsWelcome(await signedIn()), false)
  assert.match((await actions.finishIntroVideo({ watched: 50 })).error, /Try again/)
})

test('the welcome save keeps when they started, never goes from watched back to couldn’t play, and refuses a swapped video', async () => {
  const db = await world({ video: VIDEO })
  const started = ago(90)
  db.tables.contractor_intro_views.push({ pro_user_id: 'pro-owner', contractor_id: US, started_at: started, done_at: null, outcome: null })
  const swapped = await actions.finishIntroVideo({ watched: 60, url: 'https://media.crazyseal.com/site-assets/training/intro-video/old.mp4' })
  assert.match(swapped.error, /changed\. Reload/, 'a quarter of the old video isn’t a quarter of the new one')
  assert.equal(db.tables.contractor_intro_views[0].done_at, null)
  assert.equal((await actions.finishIntroVideo({ watched: 60, url: VIDEO.url })).ok, true)
  assert.equal(db.tables.contractor_intro_views[0].started_at, started, 'saving keeps when they started')
  assert.equal((await actions.finishIntroVideo({ couldNotPlay: true })).ok, true)
  assert.equal(db.tables.contractor_intro_views[0].outcome, 'watched', 'a later “couldn’t play” doesn’t undo a watch')
  assert.equal(db.tables.contractor_intro_views[0].watched_seconds, 60)
})

test('a start time that can’t be saved says so, rather than “keep watching” for ever', async () => {
  const db = await world({ video: VIDEO })
  db.hooks.before.push(({ table, query }) => {
    if (table === 'contractor_intro_views' && query.op === 'upsert') query.failWith = { code: '08006', message: 'fake: lost the connection' }
  })
  assert.equal((await actions.startIntroVideo()).ok, false, 'the page tries the start again')
  const r = await actions.finishIntroVideo({ watched: 60 })
  assert.equal(r.ok, false)
  assert.match(r.error, /Try again/)
  assert.equal(r.retryIn, undefined)
})

test('a video without a length is never used; an account on no team gets its own company, so it watches too', async () => {
  // A saved file whose length couldn't be read: "coming soon", nobody is sent to the welcome page.
  let db = await world({ video: { url: VIDEO.url, title: 'Welcome' } })
  assert.equal(await intro.needsWelcome(await signedIn()), false)
  assert.equal((await actions.finishIntroVideo({ watched: 3 })).message, 'There’s no welcome video yet')
  assert.equal(db.tables.contractor_intro_views.length, 0)

  // A Pro account on no contractor's team gets its own (automatic) company, like every account, so the welcome
  // page is for them too; it stays with them if they later join a real contractor (it's per person).
  db = await world({ as: null, video: VIDEO })
  db.tables.pro_users.push({ id: 'pro-solo', email: 'solo@example.com', display_name: 'Sam Solo', shopify_customer_id: null })
  globalThis.__cs.cookies.set('cs_pro_session', await createSession('pro-solo'))
  const solo = await signedIn()
  assert.ok(solo && solo.contractor.id !== US, 'their own company')
  assert.equal(await intro.needsWelcome(solo), true)
  assert.equal((await actions.startIntroVideo()).ok, true)
  assert.equal(db.tables.contractor_intro_views[0].pro_user_id, 'pro-solo')
})

test('staff save the welcome video only as an uploaded file with its length', async () => {
  const db = await world({ as: null })
  db.tables.staff.push({ id: 'staff-admin', auth_user_id: 'auth-admin', name: 'Sam Admin', email: 'sam@crazyseal.com', role: 'admin', is_active: true })
  globalThis.__cs.staffUserId = 'auth-admin'
  assert.match((await admin.saveIntroVideo({ url: 'https://www.youtube.com/watch?v=C5FvTulPDaY', duration: 100 })).error, /YouTube and Vimeo links can’t be used/)
  assert.match((await admin.saveIntroVideo({ url: VIDEO.url })).error, /length couldn’t be read/, 'without its length nobody could reach the quarter')
  assert.equal(db.tables.accelerator_program[0].intro_video, null)
  assert.equal((await admin.saveIntroVideo({ url: VIDEO.url, title: 'Welcome', duration: 100.27 })).ok, true)
  assert.equal(db.tables.accelerator_program[0].intro_video.duration, 100.3)
  assert.equal(db.tables.accelerator_program[0].intro_video.url, VIDEO.url)
  assert.equal((await admin.saveIntroVideo({ url: '' })).ok, true, 'an empty link takes it away')
  assert.equal(db.tables.accelerator_program[0].intro_video, null)
})

test('the welcome page goes on to Get started for a new contractor, otherwise to the page they asked for or their portal', async () => {
  assert.equal(intro.welcomeFor('/portal/orders/1234/'), '/portal/welcome/?next=%2Fportal%2Forders%2F1234%2F')
  for (const plain of [null, '/portal/', '/portal/admin/', 'https://evil.example/portal/', '/portal/welcome/?next=/portal/x/']) assert.equal(intro.welcomeFor(plain), intro.WELCOME, String(plain))
  const db = await world({ video: VIDEO })
  let viewer = await signedIn()
  assert.equal(await intro.afterWelcome(viewer, '/portal/orders/1234/'), '/portal/get-started/', 'held: their orders wait until Get started is done')
  assert.equal(await intro.afterWelcome(viewer, '/portal/support/'), '/portal/support/', 'a page they can open while held')
  assert.equal(await intro.afterWelcome(viewer, '//evil.example/'), '/portal/get-started/')
  db.tables.contractor_onboarding.push({ contractor_id: US, qualified_at: '2026-12-08T00:00:00Z', qualified_by: 'onboarding' })
  viewer = await signedIn()
  assert.equal(await intro.afterWelcome(viewer, '/portal/orders/1234/'), '/portal/orders/1234/')
  assert.equal(await intro.afterWelcome(viewer, null), '/portal/')
})

test('before 065 the steps answer “not switched on yet” and write nothing', async () => {
  const db = await world()
  db.hooks.before.push(({ table, query }) => {
    if (table === 'contractor_onboarding' || table === 'contractor_onboarding_steps') query.failWith = { code: 'PGRST205', message: `Could not find the table 'public.${table}' in the schema cache` }
  })
  const r = await actions.savePracticeKit(KIT)
  assert.equal(r.ok, false)
  assert.match(r.error, /isn’t switched on yet/)
  assert.equal((await readOnboarding(US)).available, false)
  assert.equal(await onboardingHold(await signedIn()), false, 'nobody is held while it’s off')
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

test('when the welcome video can’t be read, the steps go on: the video isn’t one of them', async () => {
  const db = await world({ video: VIDEO })
  db.hooks.before.push(({ table, query }) => {
    if (table === 'accelerator_program') query.failWith = { code: '08006', message: 'fake: lost the connection' }
  })
  assert.equal((await actions.savePracticeKit(KIT)).ok, true)
  assert.equal(db.tables.contractor_onboarding_steps.length, 1)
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
    hasVideo: false, gated: ['tier'], grant: { role: 'owner' }, tierId: TIER, orderCount: 0, jobLevels: [], tiers: db.tables.pricing_tiers, offerPct: 10, viewAs: false,
  })
  assert.equal(view.discountsKept, true)
  assert.deepEqual(view.locked, [])
  assert.equal(view.next, 'quote', 'getting started is still theirs to do')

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
  // (Not compared with the earlier keep's time: both can land in the same millisecond.)
  assert.ok(manual)
  assert.notEqual(db.tables.contractor_onboarding[0].discounts_kept_by, 'already_had', 'kept by hand this time')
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
      contractor_onboarding_steps: ['quote', 'page'].map((step) => ({ contractor_id: AUTO, step, completed_at: at, completed_by: 'pro-solo', completed_by_name: 'Sam Solo', data: {} })),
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
  assert.deepEqual(db.tables.contractor_onboarding_steps.filter((r) => r.contractor_id === REAL).map((r) => r.step).sort(), ['page', 'quote'])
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

// ─── new contractors are held at Get started (the user, 2026-12-14) ───

test('a new contractor is held at Get started; every other page sends them there, the few open ones don’t', async () => {
  const db = await world()
  const owner = await signedIn()
  assert.equal(await onboardingHold(owner), true, 'no real order, not Qualified, steps to do')
  for (const [path, run] of [
    ['/portal/', () => requireAccount('dashboard.view')],
    ['/portal/orders/', () => requireAccount('orders.view')],
    ['/portal/quotes/new/', () => requirePortal('quotes.create')],
    ['/portal/training/', () => requireAccount('training.view')],
  ]) {
    asking(path)
    assert.equal(await redirected(run), '/portal/get-started/', path)
  }
  for (const [path, run] of [
    ['/portal/get-started/', () => requirePortal('dashboard.view')],
    ['/portal/get-started/warranty/', () => requirePortal('dashboard.view')],
    ['/portal/customer-view/?practice=1', () => requirePortal('catalog.view')],
    ['/portal/account/', () => requireAccount()],
    ['/portal/support/', () => requireAccount()],
  ]) {
    asking(path)
    assert.equal(await redirected(run), null, path)
  }
  assert.equal((await loadOnboardingView(owner)).held, true)

  // Finishing the steps opens the portal.
  assert.equal((await actions.savePracticeKit(KIT)).ok, true)
  assert.equal((await actions.placePracticeOrder()).ok, true)
  assert.equal((await actions.registerPracticeWarranty(WARRANTY)).ok, true)
  assert.equal((await actions.confirmOnboardingStep('page')).qualified, true)
  asking('/portal/orders/')
  assert.equal(await redirected(() => requireAccount('orders.view')), null)
  assert.equal(await onboardingHold(await signedIn()), false)
  nothingReal(db)
})

test('never held: a real order, Qualified, kept discounts, every step done, or a read that fails', async () => {
  // A real Crazy Seal order, counted as the portal and its order-count discount count them.
  await world({ tables: REAL_ORDER })
  assert.equal(await onboardingHold(await signedIn()), false, 'a contractor who has ordered is treated as done')
  asking('/portal/orders/')
  assert.equal(await redirected(() => requireAccount('orders.view')), null)

  // A cancelled or test order isn't a real order.
  await world({ tables: { ...REAL_ORDER, shopify_orders: [{ ...REAL_ORDER.shopify_orders[0], cancelled_at: '2026-12-01T00:00:00Z' }] } })
  assert.equal(await onboardingHold(await signedIn()), true)

  await world({ tables: { contractor_onboarding: [{ contractor_id: US, qualified_at: '2026-12-08T00:00:00Z', qualified_by: 'sam@crazyseal.com' }] } })
  assert.equal(await onboardingHold(await signedIn()), false, 'Qualified (by staff)')

  await world({ tables: { contractor_onboarding: [{ contractor_id: US, qualified_at: null, discounts_kept_at: '2026-12-08T00:00:00Z', discounts_kept_by: 'already_had' }] } })
  assert.equal(await onboardingHold(await signedIn()), false, 'staff kept their discounts')

  const at = '2026-12-08T00:00:00Z'
  const all = ['quote', 'order', 'warranty', 'page'].map((step) => ({ contractor_id: US, step, completed_at: at, completed_by: null, completed_by_name: 'Chase', data: {} }))
  await world({ tables: { contractor_onboarding_steps: all } })
  assert.equal(await onboardingHold(await signedIn()), false, 'every step done but Qualified didn’t save: not held (Finish is on Get started)')

  let db = await world({ tables: REAL_ORDER })
  db.hooks.before.push(({ table, query }) => {
    if (table === 'shopify_orders') query.failWith = { code: '08006', message: 'fake: lost the connection' }
  })
  assert.equal(await onboardingHold(await signedIn()), false, 'the order count can’t be read: let in')
  db = await world()
  db.hooks.before.push(({ table, query }) => {
    if (table === 'contractor_onboarding') query.failWith = { code: '08006', message: 'fake: lost the connection' }
  })
  assert.equal(await onboardingHold(await signedIn()), false, 'onboarding can’t be read: let in')
})

test('a Team member who can’t do every step is never held, and Get started says who can; one who can is held', async () => {
  const db = await world({ as: null })
  db.tables.pro_users.push({ id: 'pro-mem', email: 'mem@roadsiderv.com', display_name: 'Max Member', shopify_customer_id: null })
  db.tables.contractor_members.push({ pro_user_id: 'pro-mem', contractor_id: US, role: 'member', status: 'active', access: ['quotes', 'warranties', 'prices'] })
  globalThis.__cs.cookies.set('cs_pro_session', await createSession('pro-mem'))
  const member = await signedIn()
  assert.equal(await onboardingHold(member), false, 'can’t order: they’d wait on someone else for ever')
  asking('/portal/quotes/')
  assert.equal(await redirected(() => requirePortal('quotes.view')), null, 'their own pages stay open')
  const view = await loadOnboardingView(member)
  assert.equal(view.held, false)
  assert.deepEqual(view.steps.find((s) => s.key === 'order').whoCan, ['Chase Stiver', 'Olive Ops'], 'whom to ask')

  // With ordering switched on they can finish it all themselves: held like the owner.
  db.tables.contractor_members.find((m) => m.pro_user_id === 'pro-mem').access = ['orders', 'warranties']
  assert.equal(await onboardingHold(await signedIn()), true)
  // A sales rep (an old fixed role) can't order either.
  globalThis.__cs.cookies.set('cs_pro_session', await createSession('pro-rep'))
  assert.equal(await onboardingHold(await signedIn()), false)
})

test('staff in View as of a new contractor see what the contractor sees: held, with their way back', async () => {
  const db = await world({ as: null })
  db.tables.staff.push({ id: 'staff-dev', auth_user_id: 'auth-dev', name: 'Dana Dev', email: 'dana@crazyseal.com', role: 'developer', is_active: true })
  globalThis.__cs.staffUserId = 'auth-dev'
  assert.ok(await startViewAs(await getPortalAdmin(), { contractorId: US }))
  const staff = await signedIn()
  assert.ok(staff.viewAs)
  assert.equal(await onboardingHold(staff), true)
  asking('/portal/orders/')
  assert.equal(await redirected(() => requireAccount('orders.view')), '/portal/get-started/')
  // Staff's steps don't count, so marking them Qualified on the admin page is what opens it.
  assert.match((await actions.savePracticeKit(KIT)).error, /viewing as/i)
  assert.equal((await admin.setContractorQualified(US, true)).ok, true)
  assert.equal(await onboardingHold(await signedIn()), false)
  assert.equal(db.tables.contractor_onboarding_steps.length, 0)
})

test('Qualified taken away by staff never comes back from a step finishing at the same moment', async () => {
  const at = '2026-12-08T00:00:00Z'
  const all = () => ['quote', 'order', 'warranty', 'page'].map((step) => ({ contractor_id: US, step, completed_at: at, completed_by: 'pro-owner', completed_by_name: 'Chase', data: step === 'order' ? { number: 'PRACTICE-1001', total: 1, summary: 'x' } : {} }))
  const takeAway = async () => {
    // As staff do it on the contractor's admin page (setContractorQualified): the steps first, then Qualified.
    globalThis.__cs.staffUserId = 'auth-admin'
    assert.equal((await admin.setContractorQualified(US, false)).ok, true)
  }

  // 1. The member's Finish reads the steps, staff take Qualified away (clearing the steps), then it reads Qualified.
  let db = await world({ tables: { contractor_onboarding: [{ contractor_id: US, qualified_at: at, qualified_by: 'onboarding', updated_at: at }], contractor_onboarding_steps: all() } })
  signInAdmin(db)
  let heads = 0
  let stepReads = 0
  let stepsRead
  const stepsSeen = new Promise((r) => (stepsRead = r))
  db.hooks.after.push(({ table, op }) => {
    // Qualifying's read of the steps (the second: the first is the step's own check).
    if (table === 'contractor_onboarding_steps' && op === 'select' && ++stepReads === 2) stepsRead()
  })
  db.hooks.before.push(async ({ table, op }) => {
    if (table !== 'contractor_onboarding' || op !== 'select' || ++heads !== 2) return
    // Qualifying's read of Qualified: let its read of the steps go first, when it reads them at the same time.
    await Promise.race([stepsSeen, new Promise((r) => setTimeout(r, 50))])
    await takeAway()
  })
  const r1 = await actions.registerPracticeWarranty(WARRANTY)
  assert.equal(r1.ok, true, r1.error)
  assert.equal(r1.qualified, false)
  assert.equal(db.tables.contractor_onboarding[0].qualified_at, null, 'still taken away')
  assert.equal(db.tables.contractor_onboarding_steps.length, 0, 'and the steps start again')

  // 2. Qualifying reads Qualified (not yet) and every step; staff mark Qualified and take it away again
  // (the steps cleared) before it writes: the row changed since it was read, so nothing is written.
  db = await world({ tables: { contractor_onboarding: [{ contractor_id: US, qualified_at: null, qualified_by: null, updated_at: at }], contractor_onboarding_steps: all() } })
  signInAdmin(db)
  stepReads = 0
  let busy = false
  db.hooks.after.push(async ({ table, op }) => {
    if (table !== 'contractor_onboarding_steps' || op !== 'select' || busy || ++stepReads !== 2) return
    busy = true
    globalThis.__cs.staffUserId = 'auth-admin'
    assert.equal((await admin.setContractorQualified(US, true)).ok, true)
    await takeAway()
  })
  const r2 = await actions.finishOnboarding()
  assert.equal(r2.ok, false, 'not Qualified')
  assert.equal(db.tables.contractor_onboarding[0].qualified_at, null)
  assert.equal(db.tables.contractor_onboarding_steps.length, 0)

  // 3. No row yet when read: one added meanwhile (staff took Qualified away) wins.
  db = await world({ tables: { contractor_onboarding_steps: all() } })
  signInAdmin(db)
  stepReads = 0
  busy = false
  db.hooks.after.push(async ({ table, op }) => {
    if (table !== 'contractor_onboarding_steps' || op !== 'select' || busy || ++stepReads !== 2) return
    busy = true
    globalThis.__cs.staffUserId = 'auth-admin'
    assert.equal((await admin.setContractorQualified(US, true)).ok, true)
    await takeAway()
  })
  assert.equal((await actions.finishOnboarding()).ok, false)
  assert.equal(db.tables.contractor_onboarding.length, 1)
  assert.equal(db.tables.contractor_onboarding[0].qualified_at, null)

  // And with nobody in the way, Finish still qualifies (the row as read).
  db = await world({ tables: { contractor_onboarding: [{ contractor_id: US, qualified_at: null, qualified_by: null, updated_at: at }], contractor_onboarding_steps: all() } })
  assert.equal((await actions.finishOnboarding()).qualified, true)
  assert.ok(db.tables.contractor_onboarding[0].qualified_at)
})
