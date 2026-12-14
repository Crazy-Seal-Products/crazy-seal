// Who sees what in a contractor's portal: Owner, Admin, the Team member tier with its switches, and
// the old fixed roles (sales manager, sales rep, operations) that Team member replaced. These tests
// read the permission matrix (src/lib/contractor/roles.ts), the menus (nav.ts) and every portal
// page's own guard from the source, and check that they agree:
//   - every capability check in portal code uses the person's whole grant, never their role alone;
//   - each page a menu lists is one its guard lets that person open, in the simple and full menus;
//   - each switch opens exactly the pages the Team page says it does, and nothing above it;
//   - nobody who had one of the old roles gains or loses anything;
//   - no switch, alone or together, ever reaches the team, the activity log or the brand.
// The runtime side (real sign-ins, invites, View as, server actions and routes against a fake
// database) is docs/statecharts/replay/crazy-seal/team-switches.test.mjs.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const roles = await import('@/lib/contractor/roles')
const nav = await import('@/lib/contractor/nav')
const { ACCESS_INFO, ACCESS_KEYS, CAPABILITIES, LEGACY_ROLES, TEAM_ROLES, accessFromRole, assignableRoles, can, canManageMember, capabilitiesOf, normalizeAccess, seesRecord } = roles

const SRC = path.resolve(import.meta.dirname, '../../src')
const APP = path.join(SRC, 'app/portal/(app)')

function walk(dir, keep) {
  const out = []
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) out.push(...walk(full, keep))
    else if (keep(full)) out.push(full)
  }
  return out
}

/**
 * The portal's pages and what each one's guard asks for: a capability, '' (any account), or null (no
 * guard: a redirect). `also`: a second capability the page checks itself right after
 * (`if (!can(viewer, '…')) notFound()`), as the roof Estimates and Budget & planning pages do for See prices.
 */
function pageGuards() {
  const files = walk(APP, (f) => /\/(page|layout)\.tsx$/.test(f))
  const layouts = new Map()
  for (const f of files.filter((f) => f.endsWith('layout.tsx'))) {
    const m = readFileSync(f, 'utf8').match(/require(?:Portal|Account)\(\s*(?:'([a-z_.]+)')?\s*\)/)
    if (m) layouts.set(path.dirname(f), m[1] ?? '')
  }
  const out = new Map()
  for (const f of files.filter((f) => f.endsWith('page.tsx'))) {
    const src = readFileSync(f, 'utf8')
    const m = src.match(/require(?:Portal|Account)\(\s*(?:'([a-z_.]+)')?\s*\)/)
    const route = `/portal${path.relative(APP, path.dirname(f)).replace(/\\/g, '/').replace(/^(?=.)/, '/')}/`.replace('/portal//', '/portal/')
    let cap = m ? (m[1] ?? '') : null
    // A section's layout guards every page under it (Training).
    for (const [dir, need] of layouts) if (path.dirname(f).startsWith(dir) && dir !== APP) cap = cap || need
    const also = src.match(/if \(!can\(viewer, '([a-z_.]+)'\)\) notFound\(\)/)?.[1] ?? null
    out.set(route, { cap, also, src })
  }
  return out
}

const GUARDS = pageGuards()
/** What the page at this address asks for. */
const need = (href) => GUARDS.get(href)?.cap
/** Whether this person gets past the page's guard (and its second check, when it has one). */
const passes = (g, href) => {
  const page = GUARDS.get(href)
  return (!page.cap || can(g, page.cap)) && (!page.also || can(g, page.also))
}

// What each old role could do. prices.view names something they always had (every dollar amount
// showed to everyone until See prices, 2026-12-09), so it's in all three.
const OLD_MATRIX = {
  sales_manager: ['dashboard.view', 'projects.view', 'projects.edit', 'customers.view', 'customers.edit', 'quotes.view', 'quotes.create', 'training.view', 'resources.view', 'roofs.view', 'roofs.edit', 'catalog.view', 'prices.view', 'team.view', 'activity.view', 'sales.view_all'],
  sales_rep: ['dashboard.view', 'projects.view', 'projects.edit', 'customers.view', 'customers.edit', 'quotes.view', 'quotes.create', 'training.view', 'resources.view', 'roofs.view', 'roofs.edit', 'catalog.view', 'prices.view'],
  operations: ['dashboard.view', 'projects.view', 'projects.edit', 'customers.view', 'orders.view', 'orders.create', 'warranties.view', 'warranties.edit', 'training.view', 'resources.view', 'roofs.view', 'roofs.edit', 'catalog.view', 'prices.view', 'sales.view_all'],
}
const MANAGING = ['team.view', 'team.manage', 'activity.view', 'brand.manage']
/**
 * The pages for managing the company: those whose guard asks for a managing capability (Team,
 * Activity, and the brand editor while its page needs brand.manage). Derived from the guards, so a
 * page another thread opens to everyone read-only (Brand studio's marketing kit, wave2/12) follows.
 */
const MANAGING_PAGES = [...GUARDS.keys()].filter((r) => MANAGING.includes(GUARDS.get(r).cap) || MANAGING.includes(GUARDS.get(r).also))
const member = (...access) => ({ role: 'member', access })

/** Every set of switches (2^7 of them). */
function everySwitchSet() {
  const out = []
  for (let mask = 0; mask < 1 << ACCESS_KEYS.length; mask++) out.push(ACCESS_KEYS.filter((_, i) => mask & (1 << i)))
  return out
}

// ---------------------------------------------------------------------------------------------
// The code

test('no portal code checks a capability with a role alone (a Team member\'s switches would be missed)', () => {
  const files = walk(SRC, (f) => /\.(ts|tsx)$/.test(f)).filter((f) => !f.endsWith(path.join('lib', 'contractor', 'roles.ts')))
  const offenders = []
  for (const f of files) {
    const src = readFileSync(f, 'utf8')
    // can(x.role, …), can(role, …), can(actor.contractorRole, …), seesRecord({ … role: x.role }…), canManageMember({ … role: viewer.role })
    const patterns = [/\bcan\(\s*[\w.]*\.role\s*,/g, /\bcan\(\s*role\s*,/g, /\bcan\(\s*[\w.]*[cC]ontractorRole\s*,/g, /\bseesRecord\(\s*\{[^}]*\brole:\s*[\w.]+\.role\b[^}]*\}/g, /\bcanManageMember\(\s*\{[^}]*\brole:\s*(viewer|v|g\.viewer|m\.viewer)\.role\b/g]
    for (const p of patterns) for (const m of src.matchAll(p)) offenders.push(`${path.relative(SRC, f)}: ${m[0]}`)
  }
  assert.deepEqual(offenders, [], 'pass the person (can(viewer, …)), not their role')
})

test('every portal page has a guard (or only redirects), and each guard names a real capability', () => {
  const known = new Set(Object.values(CAPABILITIES).flat())
  for (const [route, { cap, src }] of GUARDS) {
    if (cap === null) {
      assert.match(src, /\b(permanentRedirect|redirect)\(/, `${route} has no guard, so it must only send people elsewhere`)
      continue
    }
    if (cap) assert.ok(known.has(cap), `${route} asks for ${cap}, which no role has`)
  }
  assert.ok(GUARDS.size > 30, 'the scan found the portal pages')
})

// ---------------------------------------------------------------------------------------------
// The matrix

test('the old fixed roles keep exactly the access they had: nobody who has one gains or loses anything', () => {
  for (const [role, caps] of Object.entries(OLD_MATRIX)) {
    assert.deepEqual([...capabilitiesOf({ role })].sort(), [...caps].sort(), role)
    // Switches stored on their row are ignored: they aren't Team members.
    assert.deepEqual([...capabilitiesOf({ role, access: [...ACCESS_KEYS] })].sort(), [...caps].sort(), `${role} with switches`)
  }
  for (const role of ['owner', 'admin']) assert.equal(capabilitiesOf({ role, access: [] }).size, 22, `${role} has everything`)
})

test('a Team member with nothing switched on gets only Home, training, resources (and Support and Account)', () => {
  assert.deepEqual([...capabilitiesOf(member())].sort(), ['dashboard.view', 'resources.view', 'training.view'])
  // By role alone a Team member gets the same: a check that forgets the switches refuses, never allows.
  assert.deepEqual([...capabilitiesOf('member')].sort(), ['dashboard.view', 'resources.view', 'training.view'])
  assert.equal(can('member', 'quotes.view'), false)
})

test('each switch adds exactly its own capabilities, plus what it needs (quotes and orders bring See prices; orders bring quotes)', () => {
  const base = new Set(['dashboard.view', 'training.view', 'resources.view'])
  const withNeeds = (key, seen = new Set()) => {
    if (seen.has(key)) return seen
    seen.add(key)
    for (const n of ACCESS_INFO[key].needs ?? []) withNeeds(n, seen)
    return seen
  }
  for (const key of ACCESS_KEYS) {
    const expected = new Set(base)
    for (const k of withNeeds(key)) for (const c of ACCESS_INFO[k].grants) expected.add(c)
    assert.deepEqual([...capabilitiesOf(member(key))].sort(), [...expected].sort(), key)
  }
  assert.deepEqual(normalizeAccess(['quotes']), ['quotes', 'prices'])
  assert.deepEqual(normalizeAccess(['orders', 'orders', 'nonsense', 7, null]), ['quotes', 'orders', 'prices'], 'unknown switches and repeats are dropped; ordering brings quotes and prices')
  assert.deepEqual(normalizeAccess(null), [])
  assert.deepEqual(normalizeAccess('quotes'), [], 'only a list counts')
})

test('no set of switches ever reaches the team, the activity log or the brand, or makes a Team member a manager', () => {
  for (const access of everySwitchSet()) {
    const g = member(...access)
    for (const c of MANAGING) assert.equal(can(g, c), false, `${access.join('+') || 'none'}: ${c}`)
    assert.equal(canManageMember({ proUserId: 'me', ...g }, { proUserId: 'them', role: 'member' }), false)
  }
})

test('what each switch opens, page by page', () => {
  const pages = [...GUARDS.keys()].filter((r) => GUARDS.get(r).cap !== null).sort()
  // A quote's own page guards itself after requirePortal(): quotes, or ordering (checked in the next test).
  const opensQuote = (g) => can(g, 'quotes.view') || can(g, 'orders.create')
  const opens = (g) => pages.filter((r) => (r === '/portal/quotes/[id]/' ? opensQuote(g) : passes(g, r)))
  // Brand studio's marketing kit is everyone's with Resources, read-only (wave2/12); changing the brand takes brand.manage.
  // Getting started (wave2/10): the hub and its steps are every account's; each step says when their access can't do it.
  const gettingStarted = ['/portal/get-started/', '/portal/get-started/quote/', '/portal/get-started/warranty/']
  const always = ['/portal/', '/portal/account/', '/portal/brand/', '/portal/resources/', '/portal/rewards/', '/portal/support/', '/portal/training/', '/portal/training/[slug]/', ...gettingStarted]
  const plus = (...extra) => [...always, ...extra].sort()
  // The practice order shows the practice kit's real prices, so it goes with See prices.
  const prices = ['/portal/catalog/', '/portal/customer-view/', '/portal/get-started/order/', '/portal/systems/']
  const quotes = ['/portal/quotes/', '/portal/quotes/[id]/', '/portal/quotes/[id]/edit/', '/portal/quotes/new/']
  assert.deepEqual(opens(member()), plus())
  assert.deepEqual(opens(member('quotes')), plus(...quotes, ...prices))
  assert.deepEqual(opens(member('orders')), plus('/portal/orders/', ...quotes, ...prices), 'ordering starts from a saved quote: My quotes and the builder come with it')
  assert.deepEqual(opens(member('warranties')), plus('/portal/warranties/', '/portal/warranties/new/'))
  assert.deepEqual(opens(member('pipeline')), plus('/portal/jobs/', '/portal/pipeline/', '/portal/projects/', '/portal/projects/[id]/', '/portal/projects/new/'))
  const roofPages = pages.filter((p) => p.startsWith('/portal/roofs/'))
  const roofMoney = ['/portal/roofs/estimates/', '/portal/roofs/planning/']
  assert.deepEqual(
    opens(member('customers')),
    plus('/portal/customers/', '/portal/customers/[id]/', ...roofPages.filter((p) => !roofMoney.includes(p))),
    'roofs without See prices: everything but Estimates and Budget & planning, which are all about money',
  )
  assert.deepEqual(opens(member('customers', 'prices')), plus('/portal/customers/', '/portal/customers/[id]/', ...roofPages, ...prices))
  assert.deepEqual(opens(member('prices')), plus(...prices))
  assert.deepEqual(opens(member('everyone')), plus(), 'See everyone\'s work opens no page by itself')
  // Owners open every page; a Team member with every switch opens everything but the managing ones.
  assert.deepEqual(opens({ role: 'owner' }), pages)
  assert.deepEqual(
    opens(member(...ACCESS_KEYS)),
    pages.filter((p) => !MANAGING_PAGES.includes(p)),
  )
})

test('a quote\'s own page opens for quotes or ordering only (its guard and getPortalQuote both check)', () => {
  const page = GUARDS.get('/portal/quotes/[id]/').src
  assert.match(page, /if \(!can\(viewer, 'quotes\.view'\) && !can\(viewer, 'orders\.create'\)\) notFound\(\)/)
  const lookup = readFileSync(path.join(SRC, 'lib/quotes/portal.ts'), 'utf8')
  assert.match(lookup, /if \(!can\(viewer, 'quotes\.view'\) && !can\(viewer, 'orders\.create'\)\) return null/)
})

test('seesRecord: without See everyone\'s work a Team member sees only their own records', () => {
  assert.equal(seesRecord({ proUserId: 'me', ...member('pipeline') }, ['them']), false)
  assert.equal(seesRecord({ proUserId: 'me', ...member('pipeline') }, [null, 'me']), true)
  assert.equal(seesRecord({ proUserId: 'me', ...member('pipeline', 'everyone') }, ['them']), true)
})

// ---------------------------------------------------------------------------------------------
// Giving roles

test('only Owner, Admin and Team member are ever given; admins can\'t make owners; nobody else can give any', () => {
  assert.deepEqual(TEAM_ROLES, ['owner', 'admin', 'member'])
  assert.deepEqual(assignableRoles('owner'), ['owner', 'admin', 'member'])
  assert.deepEqual(assignableRoles('admin'), ['admin', 'member'])
  for (const r of ['member', ...LEGACY_ROLES, null, undefined, 'nonsense']) assert.deepEqual(assignableRoles(r), [], String(r))
})

test('moving someone to Team member never gives them more than their old role had', () => {
  for (const role of LEGACY_ROLES) {
    const after = capabilitiesOf(member(...accessFromRole(role)))
    for (const c of after) assert.ok(CAPABILITIES[role].includes(c), `${role} → Team member gained ${c}`)
  }
  assert.deepEqual(
    accessFromRole('operations'),
    ['warranties', 'pipeline', 'prices', 'everyone'],
    'operations had no quotes, so ordering (which brings quotes) starts off; it could look at customers but not change them, so Customers starts off too',
  )
  assert.deepEqual(accessFromRole('sales_rep'), ['quotes', 'pipeline', 'customers', 'prices'])
  assert.deepEqual(accessFromRole('sales_manager'), ['quotes', 'pipeline', 'customers', 'prices', 'everyone'])
  assert.deepEqual(accessFromRole('owner'), ['quotes', 'warranties', 'prices'], 'a demoted owner starts from the new-member defaults')
})

test('managing: owners anyone but themselves, admins everyone but owners, nobody else', () => {
  const owner = { proUserId: 'o', role: 'owner' }
  const admin = { proUserId: 'a', role: 'admin' }
  assert.equal(canManageMember(owner, { proUserId: 'o', role: 'owner' }), false, 'not themselves')
  assert.equal(canManageMember(owner, { proUserId: 'x', role: 'owner' }), true)
  assert.equal(canManageMember(admin, { proUserId: 'x', role: 'owner' }), false)
  assert.equal(canManageMember(admin, { proUserId: 'x', role: 'member' }), true)
  for (const role of ['member', ...LEGACY_ROLES]) assert.equal(canManageMember({ proUserId: 'm', role, access: [...ACCESS_KEYS] }, { proUserId: 'x', role: 'member' }), false, role)
})

// ---------------------------------------------------------------------------------------------
// Menus

test('the simple menu is the meeting\'s short list: build a kit, my quotes, orders, warranties, training, support (now Crazy Curtis)', () => {
  // In this order. Another item may join it (onboarding's Get started), but these stay, and Home comes first.
  // Training joined on the owner's word (2026-12-09). Support is called Crazy Curtis since 2026-12-14 (the owner's word).
  const labels = nav.SIMPLE_NAV.map((i) => i.label)
  const core = ['Home', 'Build a kit', 'My quotes', 'Orders', 'Warranties', 'Training', 'Crazy Curtis']
  assert.deepEqual(labels.filter((l) => core.includes(l)), core)
  assert.equal(labels[0], 'Home')
  assert.ok(labels.length <= 8, 'still short')
  const coreOf = (items) => items.map((i) => i.label).filter((l) => core.includes(l))
  assert.deepEqual(
    nav.navFor({ role: 'owner' }, 'simple')[0].items.filter((i) => core.includes(i.label)).map((i) => i.href),
    ['/portal/', '/portal/quotes/new/', '/portal/quotes/', '/portal/orders/', '/portal/warranties/', '/portal/training/', '/portal/support/'],
  )
  // A Team member's simple menu is filtered to their switches. Training is everyone's.
  assert.deepEqual(coreOf(nav.navFor(member(), 'simple')[0].items), ['Home', 'Training', 'Crazy Curtis'])
  assert.deepEqual(coreOf(nav.navFor(member('warranties'), 'simple')[0].items), ['Home', 'Warranties', 'Training', 'Crazy Curtis'])
  assert.deepEqual(coreOf(nav.navFor(member('quotes'), 'simple')[0].items), ['Home', 'Build a kit', 'My quotes', 'Training', 'Crazy Curtis'])
  assert.deepEqual(coreOf(nav.navFor(member('orders'), 'simple')[0].items), ['Home', 'Build a kit', 'My quotes', 'Orders', 'Training', 'Crazy Curtis'])
  assert.deepEqual(coreOf(nav.navForPersonal('simple')[0].items), ['Home', 'Orders', 'Warranties', 'Training', 'Crazy Curtis'])
})

test('every menu lists only pages its person can open, for every role and every set of switches, simple and full', () => {
  const grants = [{ role: 'owner' }, { role: 'admin' }, ...LEGACY_ROLES.map((role) => ({ role })), ...everySwitchSet().map((a) => member(...a))]
  for (const g of grants) {
    for (const view of ['simple', 'full']) {
      for (const item of nav.navFor(g, view).flatMap((x) => x.items)) {
        assert.ok(GUARDS.has(item.href), `${item.href} is a page`)
        assert.ok(passes(g, item.href), `${g.role}${g.access ? `(${g.access.join('+')})` : ''} ${view}: ${item.label} needs ${need(item.href)}${GUARDS.get(item.href).also ? ` and ${GUARDS.get(item.href).also}` : ''}`)
        assert.ok(nav.allows(g, item), `${item.label} is listed only with its own capability`)
      }
    }
  }
  // Nothing in either menu is a Team or Activity link for a Team member.
  const all = member(...ACCESS_KEYS)
  const hrefs = ['simple', 'full'].flatMap((v) => nav.navFor(all, v).flatMap((x) => x.items.map((i) => i.href)))
  assert.ok(MANAGING_PAGES.includes('/portal/team/') && MANAGING_PAGES.includes('/portal/activity/'), 'the scan finds the managing pages')
  for (const h of MANAGING_PAGES) assert.ok(!hrefs.includes(h), h)
})

test('each menu item needs exactly what its page\'s guard needs (the menu never hides a page someone can open, or shows one they can\'t)', () => {
  const items = [...nav.SIMPLE_NAV, ...nav.NAV_GROUPS.flatMap((g) => g.items)]
  for (const item of items) {
    const cap = need(item.href)
    // Pages every account opens (Support, Account) list under dashboard.view, which everyone has.
    assert.equal(cap || 'dashboard.view', item.needs, `${item.href}`)
    assert.equal(GUARDS.get(item.href).also, item.alsoNeeds ?? null, `${item.href}: the page's second check and the menu's alsoNeeds`)
  }
  // And the other way: a menu that lists a page someone can't open would show up above; a page someone can
  // open that no menu offers them is fine (every page stays reachable by its address).
})

test('the welcome tour is View all\'s alone: the simple portal has no tour and no Tour button (the owner\'s word, 2026-12-14)', () => {
  // Its only introduction is the welcome video (wave2/10). In View all the tour opens by itself the
  // first time, and the Tour button replays it.
  const frame = readFileSync(path.join(SRC, 'components/contractor/PortalFrame.tsx'), 'utf8')
  assert.match(frame, /autoStart=\{phase === 'ready' && view === 'full'\}/)
  assert.match(frame, /\{view === 'full' && \(\s*<TourButton/)
  assert.equal((frame.match(/<TourButton/g) ?? []).length, 1, 'no other Tour button')
  // Add to home screen waits for the tour only where one plays, or the simple portal would never offer it.
  assert.match(frame, /<PortalHomeScreen [^>]*afterTour=\{view === 'full'\}/)
  const popup = readFileSync(path.join(SRC, 'components/home-screen/core.tsx'), 'utf8')
  assert.match(popup, /\(afterTour && !tourSeen\(app, userKey\)\)/)
  // One tour, View all's: no simple version left.
  const tour = readFileSync(path.join(SRC, 'components/onboarding/portal-tour.ts'), 'utf8')
  assert.doesNotMatch(tour, /simple\s*[?:=]/)
})

// ---------------------------------------------------------------------------------------------
// See prices: every dollar amount (the owner's word, 2026-12-09)

test('See prices is the only way a Team member sees a dollar amount, and quotes and ordering bring it', () => {
  for (const access of everySwitchSet()) {
    const g = member(...access)
    const on = normalizeAccess(access)
    assert.equal(can(g, 'prices.view'), on.includes('prices'), `${access.join('+') || 'none'}`)
    assert.equal(can(g, 'prices.view'), can(g, 'catalog.view'), 'the price list and every other amount go together')
    // Anything that shows prices by nature brings See prices with it.
    for (const c of ['quotes.view', 'quotes.create', 'orders.view', 'orders.create']) if (can(g, c)) assert.ok(can(g, 'prices.view'), `${access.join('+')}: ${c} without prices`)
  }
  for (const role of ['owner', 'admin', ...LEGACY_ROLES]) assert.ok(can({ role }, 'prices.view'), role)
})

test('without See prices, amounts are left out on the server: job values, roof estimates, plans and costs, activity', () => {
  const projects = readFileSync(path.join(SRC, 'lib/contractor/projects.ts'), 'utf8')
  assert.match(projects, /value: prices \? Number\(project\.value\) \|\| 0 : 0/)
  assert.match(projects, /normalize\(r, names, prices\)/)
  assert.match(projects, /withoutAmounts\(viewer, rows\)/)
  const roofs = readFileSync(path.join(SRC, 'lib/contractor/roofs.ts'), 'utf8')
  assert.match(roofs, /parts\.estimates && prices \?/)
  assert.match(roofs, /parts\.plans && prices \?/)
  assert.match(roofs, /est_cost: null/)
  const roofActions = readFileSync(path.join(SRC, 'lib/contractor/roof-actions.ts'), 'utf8')
  for (const fn of ['saveEstimate', 'setEstimateStatus', 'linkEstimateQuote', 'deleteEstimate', 'savePlanItem', 'setPlanStatus', 'deletePlanItem']) {
    assert.match(roofActions, new RegExp(`export async function ${fn}\\([^)]*\\): Promise<PortalResult> \\{\\n  const g = await pricedRoofAction\\(\\)`), `${fn} needs See prices`)
  }
  for (const page of ['customers/[id]/page.tsx', 'activity/page.tsx']) assert.match(readFileSync(path.join(APP, page), 'utf8'), /withoutAmounts\(viewer/, page)
})
