// The two home screen apps' manifests and icons (src/lib/home-screen/apps.ts, public/app-icons) and the
// steps shown for each phone, tablet and browser (src/lib/home-screen/steps.ts).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'

const { HOME_SCREEN_APPS, manifestFor, appMetadata, phoneLink, ADD_PARAM } = await import('@/lib/home-screen/apps')
const { CONTRACTOR_SIGN_IN, safePortalNext } = await import('@/lib/contractor/next-path')
const { homeScreenSteps } = await import('@/lib/home-screen/steps')
const { GET: portalManifest } = await import('@/app/portal/manifest.webmanifest/route')
const { GET: adminManifest } = await import('@/app/portal/admin/manifest.webmanifest/route')

const PUBLIC = path.resolve(import.meta.dirname, '../../public')
const inScope = (url, scope) => url.startsWith(scope)

test('each manifest has what Chrome and Safari need to install it, full screen, at its own start page', async () => {
  for (const [app, GET, start, scope] of [
    ['portal', portalManifest, '/portal/', '/portal/'],
    ['admin', adminManifest, '/portal/admin/', '/portal/'],
  ]) {
    const res = GET()
    assert.match(res.headers.get('content-type'), /^application\/manifest\+json/)
    const m = await res.json()
    assert.deepEqual(m, manifestFor(app))
    assert.ok(m.name && m.short_name && m.short_name.length <= 12, `${app}: a name and a short name that fits under an icon`)
    assert.equal(m.start_url, start)
    assert.equal(m.id, start)
    assert.equal(m.scope, scope)
    assert.ok(inScope(m.start_url, m.scope))
    assert.equal(m.display, 'standalone')
    assert.match(m.theme_color, /^#[0-9A-F]{6}$/i)
    assert.match(m.background_color, /^#[0-9A-F]{6}$/i)
    for (const [size, purpose] of [['192x192', 'any'], ['512x512', 'any'], ['192x192', 'maskable'], ['512x512', 'maskable']]) {
      const icon = m.icons.find((i) => i.sizes === size && i.purpose === purpose)
      assert.ok(icon, `${app}: a ${purpose} icon at ${size}`)
      const meta = await sharp(path.join(PUBLIC, icon.src)).metadata()
      assert.equal(`${meta.width}x${meta.height}`, size, icon.src)
      assert.equal(meta.format, 'png')
    }
  }
})

test('the two apps are separate: different ids, names and icons', () => {
  const p = manifestFor('portal')
  const a = manifestFor('admin')
  assert.notEqual(p.id, a.id)
  assert.notEqual(p.short_name, a.short_name)
  assert.notEqual(p.icons[0].src, a.icons[0].src)
})

test('the home screen icons iPhones use are solid all the way to the corners (iOS fills clear pixels with black)', async () => {
  for (const app of ['portal', 'admin']) {
    const file = path.join(PUBLIC, HOME_SCREEN_APPS[app].icons.apple)
    const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    assert.equal(info.width, 180)
    let clear = 0
    for (let i = 3; i < data.length; i += 4) if (data[i] < 255) clear++
    assert.equal(clear, 0, `${app}: no see-through pixels`)
  }
})

test('the maskable icons keep the logo inside the round safe zone (80% across)', async () => {
  for (const app of ['portal', 'admin']) {
    const file = path.join(PUBLIC, HOME_SCREEN_APPS[app].icons.maskable512)
    const { data, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true })
    const bg = [...data.subarray(0, 3)]
    const r = 0.4 * info.width
    const c = info.width / 2
    let outside = 0
    for (let y = 0; y < info.height; y++) {
      for (let x = 0; x < info.width; x++) {
        if (Math.hypot(x + 0.5 - c, y + 0.5 - c) <= r) continue
        const i = (y * info.width + x) * info.channels
        if (Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]) > 24) outside++
      }
    }
    assert.equal(outside, 0, `${app}: logo pixels outside the safe zone`)
  }
})

test('the head tags: each app links its own manifest and home screen icon', () => {
  for (const app of ['portal', 'admin']) {
    const meta = appMetadata(app)
    assert.equal(meta.manifest, HOME_SCREEN_APPS[app].manifestPath)
    assert.equal(meta.appleWebApp.capable, true)
    assert.equal(meta.appleWebApp.title, HOME_SCREEN_APPS[app].labels.iconName)
    assert.equal(meta.icons.apple[0].url, HOME_SCREEN_APPS[app].icons.apple)
    assert.equal(meta.other['apple-mobile-web-app-capable'], 'yes')
  }
  // The manifest routes are where the head tags say they are.
  assert.ok(readFileSync(path.resolve(import.meta.dirname, '../../src/app/portal/manifest.webmanifest/route.ts'), 'utf8').includes("manifestResponse('portal')"))
  assert.ok(readFileSync(path.resolve(import.meta.dirname, '../../src/app/portal/admin/manifest.webmanifest/route.ts'), 'utf8').includes("manifestResponse('admin')"))
})

const labels = HOME_SCREEN_APPS.portal.labels

test('iPhone Safari: Share at the bottom, Add to Home Screen, Add — with a picture of each step', () => {
  const s = homeScreenSteps({ kind: 'ios', device: 'iphone', browser: 'safari', needsSafari: false }, labels)
  assert.equal(s.steps.length, 4)
  assert.match(s.steps[0].text, /Share button at the bottom/)
  assert.deepEqual(s.steps[0].picture, { kind: 'bar', at: 'bottom', icon: 'share' })
  assert.match(s.steps[1].text, /Add to Home Screen/)
  assert.equal(s.steps[1].picture.label, 'Add to Home Screen')
  assert.match(s.steps[2].text, /tap Add/)
  assert.equal(s.steps[2].picture.button, 'Add')
  assert.equal(s.steps[3].picture.kind, 'home')
  assert.ok(s.steps.every((step) => step.picture), 'every step has a picture')
  assert.match(s.note, /sign in once/)
  assert.equal(s.openIn, null)
})

test('iPad Safari: Share at the top right', () => {
  const s = homeScreenSteps({ kind: 'ios', device: 'ipad', browser: 'safari', needsSafari: false }, labels)
  assert.match(s.title, /iPad/)
  assert.match(s.steps[0].text, /top right/)
  assert.equal(s.steps[0].picture.at, 'top')
})

test('other iPhone browsers: their own way to Share, then the same steps', () => {
  const chrome = homeScreenSteps({ kind: 'ios', device: 'iphone', browser: 'chrome', needsSafari: false }, labels)
  assert.match(chrome.steps[0].text, /address bar, at the top/)
  const edge = homeScreenSteps({ kind: 'ios', device: 'iphone', browser: 'edge', needsSafari: false }, labels)
  assert.match(edge.steps[0].text, /•••.*Share/)
  const firefox = homeScreenSteps({ kind: 'ios', device: 'iphone', browser: 'firefox', needsSafari: false }, labels)
  assert.match(firefox.steps[0].text, /menu button.*Share/)
  for (const s of [chrome, edge, firefox]) {
    assert.match(s.steps[1].text, /Add to Home Screen/)
    assert.ok(s.steps.every((step) => step.picture))
  }
})

test('a browser that can’t (an app’s own, or old iOS): open it in Safari, with a link to copy', () => {
  const s = homeScreenSteps({ kind: 'ios', device: 'iphone', browser: 'other', needsSafari: true }, labels)
  assert.equal(s.openIn, 'Safari')
  assert.match(s.title, /Safari/)
})

test('Android browsers: each one’s menu, item and button', () => {
  const expect = { chrome: ['Add to home screen', 'Install'], samsung: ['Add page to', 'Add'], edge: ['Add to phone', 'Install'], firefox: ['Add app to Home screen', 'Add'] }
  for (const [browser, [item, button]] of Object.entries(expect)) {
    const s = homeScreenSteps({ kind: 'android', browser }, labels)
    assert.equal(s.steps.length, 4, browser)
    assert.equal(s.steps[1].picture.label, item, browser)
    assert.equal(s.steps[2].picture.button, button, browser)
    assert.match(s.note, /already signed in/)
  }
  const other = homeScreenSteps({ kind: 'android', browser: 'other' }, labels)
  assert.equal(other.openIn, 'Chrome')
  const inApp = homeScreenSteps({ kind: 'android', browser: 'in-app' }, labels)
  assert.equal(inApp.openIn, 'Chrome')
  assert.match(inApp.title, /Chrome/)
  assert.match(inApp.steps[2].text, /initials at the top right/)
})

test('computers: Chrome and Edge install it, Safari adds it to the Dock', () => {
  assert.match(homeScreenSteps({ kind: 'desktop', browser: 'chrome' }, labels).steps[1].text, /Install page as app/)
  assert.match(homeScreenSteps({ kind: 'desktop', browser: 'edge' }, labels).steps[1].text, /Install this site as an app/)
  const safari = homeScreenSteps({ kind: 'desktop', browser: 'safari' }, labels)
  assert.match(safari.title, /Dock/)
  assert.match(safari.steps[1].text, /Add to Dock/)
})

test('nothing to explain: installed, not possible, or the browser’s own one tap', () => {
  assert.equal(homeScreenSteps({ kind: 'installed' }, labels), null)
  assert.equal(homeScreenSteps({ kind: 'none' }, labels), null)
  assert.equal(homeScreenSteps({ kind: 'one-tap', touch: true }, labels), null)
})

test('the admin’s steps name its own icon, and say where its own item is', () => {
  const s = homeScreenSteps({ kind: 'ios', device: 'iphone', browser: 'safari', needsSafari: false }, HOME_SCREEN_APPS.admin.labels)
  assert.match(s.steps[3].text, /CS Admin is now on your home screen/)
  assert.match(s.note, /staff email and password/)
  // The admin has no initials button at the top right: it points at Your account.
  const inApp = homeScreenSteps({ kind: 'ios', device: 'iphone', browser: 'other', needsSafari: true }, HOME_SCREEN_APPS.admin.labels)
  assert.match(inApp.steps[2].text, /Your account/)
  assert.doesNotMatch(inApp.steps[2].text, /initials/)
})

test('the portal app covers the portal only, and its sign-in page is inside it', async () => {
  const portal = manifestFor('portal')
  assert.equal(portal.scope, '/portal/')
  for (const outside of ['/', '/professionals/', '/contractor/roadside-rv/', '/pro/login/']) assert.ok(!inScope(outside, portal.scope), `${outside} opens in the browser`)
  // An iPhone opens an address outside the app in a separate sheet: the portal's sign-in has to be inside.
  assert.ok(inScope(CONTRACTOR_SIGN_IN, portal.scope), CONTRACTOR_SIGN_IN)
  const page = readFileSync(path.resolve(import.meta.dirname, '../../src/app/portal/sign-in/page.tsx'), 'utf8')
  assert.match(page, /^export \{ default \} from '@\/app\/pro\/login\/page'$/m, '/portal/sign-in/ is the Pro Hub sign-in page itself')
  // The admin's own sign-in and View as stay inside the admin app.
  for (const page of ['/portal/admin/', '/portal/login/', '/portal/']) assert.ok(inScope(page, manifestFor('admin').scope), page)
})

test("the code on a computer's pop-up opens a page with the steps, and survives signing in", () => {
  assert.equal(phoneLink('portal', 'https://crazyseal.com'), `https://crazyseal.com/portal/?${ADD_PARAM}=1`)
  // The admin's pages send someone signed out to sign in without it, so the admin's code opens the staff
  // sign-in itself, which notes it (and goes straight on to the admin, with it, if they're signed in).
  assert.equal(phoneLink('admin', 'https://crazyseal.com'), `https://crazyseal.com/portal/login/?${ADD_PARAM}=1`)
  for (const app of ['portal', 'admin']) assert.ok(inScope(new URL(phoneLink(app, 'https://crazyseal.com')).pathname, manifestFor(app).scope), app)
  // Signed out on the phone: the sign-in page's ?next= keeps the whole address, steps included.
  const back = new URL(phoneLink('portal', 'https://crazyseal.com'))
  assert.equal(safePortalNext(back.pathname + back.search), `/portal/?${ADD_PARAM}=1`)
})

test('the staff sign-in, opened from the code, notes the steps or goes on to the admin with them', () => {
  const page = readFileSync(path.resolve(import.meta.dirname, '../../src/app/portal/login/page.tsx'), 'utf8')
  assert.match(page, /const wantsSteps = \(await searchParams\)\[ADD_PARAM\] === '1'/)
  // Signed in: on to the first admin page their role opens (the Dashboard, since 2026-12-10), with the
  // request when there is one (Overview would send a role without it on and lose it).
  assert.match(page, /const home = homeFor\(await getAdminSections\(\)\)/)
  assert.match(page, /redirect\(wantsSteps \? `\$\{home\}\?\$\{ADD_PARAM\}=1` : home\)/)
  assert.match(page, /<PortalLogin wantsSteps=\{wantsSteps\} \/>/)
  const form = readFileSync(path.resolve(import.meta.dirname, '../../src/components/portal/PortalLogin.tsx'), 'utf8')
  assert.match(form, /\{wantsSteps && <HomeScreenWantedNote app="admin" \/>\}/)
  const pro = readFileSync(path.resolve(import.meta.dirname, '../../src/app/pro/login/page.tsx'), 'utf8')
  assert.match(pro, /const wantsSteps = signInWantsSteps\(params\)/)
  assert.match(pro, /\{wantsSteps && <HomeScreenWantedNote app="portal" \/>\}/)
})

test("a signed-in staff member's first admin page takes the request as it is (no query of its own), whatever their sections", async () => {
  const { homeFor } = await import('@/lib/portal/admin/permissions')
  const { ADMIN_SECTIONS } = await import('@/lib/portal/admin/sections')
  for (const home of [...ADMIN_SECTIONS.map((s) => homeFor([s.key])), homeFor([])]) {
    assert.match(home, /^\/portal\/admin\/[a-z0-9\-/]*$/, home)
    assert.ok(inScope(home, manifestFor('admin').scope), home)
  }
})

test('what a sign-in page notes lasts through signing in, an hour at most, for its own app, and once', async () => {
  const { noteStepsWanted, stepsWanted, forgetStepsWanted, signInWantsSteps, WANTED_FOR_MS } = await import('@/lib/home-screen/wanted')
  const box = new Map()
  const store = { getItem: (k) => (box.has(k) ? box.get(k) : null), setItem: (k, v) => box.set(k, String(v)), removeItem: (k) => box.delete(k) }
  const t = Date.parse('2026-12-10T03:00:00Z')
  assert.equal(stepsWanted('admin', t, store), false)
  noteStepsWanted('admin', t, store)
  assert.equal(stepsWanted('admin', t + 5 * 60_000, store), true, 'signed in five minutes later')
  assert.equal(stepsWanted('portal', t + 5 * 60_000, store), false, "the other app's pop-up doesn't take it")
  assert.equal(stepsWanted('admin', t + WANTED_FOR_MS, store), false, 'an hour on, forgotten')
  assert.equal(box.size, 0, 'and cleared from the device')
  noteStepsWanted('admin', t, store)
  assert.equal(stepsWanted('admin', t - 1000, store), false, 'a clock that went back')
  noteStepsWanted('admin', t, store)
  forgetStepsWanted('admin', store)
  assert.equal(stepsWanted('admin', t + 1000, store), false, 'shown once, then forgotten')
  // Storage that throws (private browsing, storage off): nothing noted, nothing breaks.
  const broken = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') }, removeItem: () => { throw new Error('denied') } }
  noteStepsWanted('admin', t, broken)
  assert.equal(stepsWanted('admin', t, broken), false)
  forgetStepsWanted('admin', broken)
  assert.equal(stepsWanted('admin', t, null), false)
  // Which sign-in addresses ask for it: on the page itself, or on the page it opens next.
  const q = (s) => new URLSearchParams(s)
  assert.equal(signInWantsSteps(q(`${ADD_PARAM}=1`)), true)
  assert.equal(signInWantsSteps(q(`next=${encodeURIComponent(`/portal/?${ADD_PARAM}=1`)}`)), true)
  assert.equal(signInWantsSteps(q('next=/portal/')), false)
  assert.equal(signInWantsSteps(q(`${ADD_PARAM}=0`)), false)
  assert.equal(signInWantsSteps(q('')), false)
  // The portal's real sign-in address for a phone that scanned the code (the guard's, below).
  assert.equal(signInWantsSteps(new URL(`/portal/sign-in/?next=${encodeURIComponent(`/portal/?${ADD_PARAM}=1`)}`, 'https://crazyseal.com').searchParams), true)
})

test('a signed-out phone that scanned the code signs in inside the portal app and comes back to the steps', async () => {
  const { setup } = await import('../helpers.mjs')
  const { portalSignIn, PORTAL_SIGN_IN } = await import('@/lib/contractor/guard')
  setup()
  // src/proxy.ts hands the page that was asked for to the portal's pages in this header.
  globalThis.__cs.headers.set('x-cs-portal-path', `/portal/?${ADD_PARAM}=1`)
  const to = await portalSignIn()
  assert.equal(to, `/portal/sign-in/?next=${encodeURIComponent(`/portal/?${ADD_PARAM}=1`)}`)
  assert.ok(inScope(to, manifestFor('portal').scope), 'the sign-in page is inside the app')
  assert.equal(safePortalNext(new URL(to, 'https://crazyseal.com').searchParams.get('next')), `/portal/?${ADD_PARAM}=1`)
  globalThis.__cs.headers.set('x-cs-portal-path', '/portal/')
  assert.equal(await portalSignIn(), PORTAL_SIGN_IN)
  assert.equal(PORTAL_SIGN_IN, '/portal/sign-in/?next=/portal/')
})

test("the portal's printable proposal is inside the portal app too", () => {
  const scope = manifestFor('portal').scope
  const editor = readFileSync(path.resolve(import.meta.dirname, '../../src/components/quotes/ProposalEditor.tsx'), 'utf8')
  const href = /const pdfHref = `([^`]+)`/.exec(editor)?.[1]
  assert.ok(href && inScope(href, scope), href)
  const page = readFileSync(path.resolve(import.meta.dirname, '../../src/app/portal/print/proposal/[id]/page.tsx'), 'utf8')
  assert.match(page, /^export \{ default, generateMetadata \} from '@\/app\/print\/proposal\/\[id\]\/page'$/m)
})
