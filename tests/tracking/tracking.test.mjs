// Visitor tracking (/api/tracking/*): private pages and secret links are never stored (finding G2),
// what a browser sends is bounded and bound to its own visit, and a visit only counts as converted
// when a lead really came from it (Should-fix 14).
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, post } from '../helpers.mjs'

const { POST: sessionRoute } = await import('@/app/api/tracking/session/route')
const { POST: pageview } = await import('@/app/api/tracking/pageview/route')
const { POST: event } = await import('@/app/api/tracking/event/route')
const { POST: identify } = await import('@/app/api/tracking/identify/route')
const { isPrivatePath, redactUrl } = await import('@/lib/tracking/private-paths')
const { verifyCertificateToken, certificateToken } = await import('@/lib/warranty/certificate')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')

const V = '11111111-1111-4111-8111-111111111111'
const S = '22222222-2222-4222-8222-222222222222'
const OTHER_V = '33333333-3333-4333-8333-333333333333'
const OTHER_S = '44444444-4444-4444-8444-444444444444'

function world() {
  resetLocalRateLimits()
  return setup({
    tables: {
      visitors: [{ id: V, fingerprint: V }, { id: OTHER_V, fingerprint: OTHER_V }],
      sessions: [{ id: S, visitor_id: V, converted: false }, { id: OTHER_S, visitor_id: OTHER_V, converted: false }],
      page_views: [], journey_events: [], leads: [],
    },
  })
}

test('which pages are private', () => {
  for (const path of ['/portal/admin/leads/', '/print/warranty-certificate/abc', '/pro/reset/', '/portal/set-password/', '/portal/reset-password/', '/quote/3f9a1c2e/', '/api/leads/', '/print/proposal/q-1/', '/portal/print/proposal/q-1/']) assert.equal(isPrivatePath(path), true, path)
  for (const path of ['/', '/quote/', '/quote', '/warranty/', '/warranty/certificate/', '/portal/', '/pro/login/', '/contractor/roadside-rv/', '/products/crazy-seal-roof-membrane/']) assert.equal(isPrivatePath(path), false, path)
})

test('secret parameters and fragments are removed from a URL that is kept', () => {
  assert.equal(redactUrl('https://crazyseal.com/contact/?utm_source=google&token=abc123#frag'), 'https://crazyseal.com/contact/?utm_source=google&token=%5Bremoved%5D')
  assert.equal(redactUrl('https://crazyseal.com/print/warranty-certificate/abc?t=0123456789abcdef'), 'https://crazyseal.com/print/warranty-certificate/abc')
  assert.equal(redactUrl('/quote/3f9a1c2e5b7d/?x=1'), '/quote/[token]/')
  assert.equal(redactUrl('https://crazyseal.com/pro/reset/?token=deadbeef&welcome=1'), 'https://crazyseal.com/pro/reset/')
  assert.equal(redactUrl(null), null)
})

test('a page view of a certificate, a reset link or a quote is not stored, whatever the browser sends', async () => {
  const db = world()
  for (const [pagePath, pageUrl] of [
    ['/print/warranty-certificate/abc', 'https://crazyseal.com/print/warranty-certificate/abc?t=0123456789abcdef0123456789abcdef'],
    ['/pro/reset/', 'https://crazyseal.com/pro/reset/?token=deadbeef'],
    ['/portal/set-password/', 'https://crazyseal.com/portal/set-password/?token=deadbeef'],
    ['/quote/3f9a1c2e5b7d4e8f/', 'https://crazyseal.com/quote/3f9a1c2e5b7d4e8f/'],
  ]) {
    const res = await post(pageview, '/api/tracking/pageview/', { sessionId: S, visitorId: V, pagePath, pageUrl })
    assert.deepEqual(await res.json(), { success: true, skipped: 'private' })
  }
  assert.equal(db.tables.page_views.length, 0)
  // A public page with a secret parameter is stored without it.
  await post(pageview, '/api/tracking/pageview/', { sessionId: S, visitorId: V, pagePath: '/warranty/', pageUrl: 'https://crazyseal.com/warranty/?utm_source=email&token=deadbeef' })
  assert.equal(db.tables.page_views.length, 1)
  assert.ok(!db.tables.page_views[0].page_url.includes('deadbeef'))
  assert.match(db.tables.page_views[0].page_url, /utm_source=email/)
})

test('a visit that lands on a private page is not recorded; others lose their secret parameters', async () => {
  const db = world()
  const fresh = { visitorId: '55555555-5555-4555-8555-555555555555', sessionId: '66666666-6666-4666-8666-666666666666', isNewVisitor: true, isNewSession: true }
  let res = await post(sessionRoute, '/api/tracking/session/', { ...fresh, landingPage: '/print/warranty-certificate/abc', urlParams: { t: 'sig' } })
  assert.deepEqual(await res.json(), { success: true, skipped: 'private' })
  assert.equal(db.tables.visitors.length, 2)
  res = await post(sessionRoute, '/api/tracking/session/', { ...fresh, landingPage: '/contact/', referrer: 'https://mail.example/inbox?token=abc', utm: { utm_source: 'google' }, urlParams: { utm_source: 'google', token: 'abc', email: 'dana@example.com' } })
  assert.equal(res.status, 200)
  const session = db.tables.sessions.find((s) => s.id === fresh.sessionId)
  assert.deepEqual(session.url_params, { utm_source: 'google' })
  assert.ok(!session.referrer.includes('abc'))
})

test('ids must be UUIDs, bodies are capped, and long fields are cut', async () => {
  const db = world()
  assert.equal((await post(pageview, '/api/tracking/pageview/', { sessionId: 'x', visitorId: V, pagePath: '/' })).status, 400)
  assert.equal((await post(pageview, '/api/tracking/pageview/', { sessionId: S, visitorId: { $ne: null }, pagePath: '/' })).status, 400)
  assert.equal((await post(pageview, '/api/tracking/pageview/', JSON.stringify({ sessionId: S, visitorId: V, pagePath: '/', pageTitle: 'x'.repeat(40_000) }))).status, 413)
  assert.equal((await post(pageview, '/api/tracking/pageview/', 'not json')).status, 400)
  await post(pageview, '/api/tracking/pageview/', { sessionId: S, visitorId: V, pagePath: '/', pageTitle: 'T'.repeat(5000) })
  assert.equal(db.tables.page_views[0].page_title.length, 300)
  await post(event, '/api/tracking/event/', { visitorId: V, sessionId: S, eventType: 'video_played', eventData: { blob: 'x'.repeat(10_000) } })
  assert.deepEqual(db.tables.journey_events[0].event_data, { dropped: 'too large' })
})

test('a page view or event cannot be filed under someone else\'s session', async () => {
  const db = world()
  const res = await post(pageview, '/api/tracking/pageview/', { sessionId: OTHER_S, visitorId: V, pagePath: '/' })
  assert.equal((await res.json()).warning, 'session_not_found')
  assert.equal(db.tables.page_views.length, 0)
  await post(event, '/api/tracking/event/', { visitorId: V, sessionId: OTHER_S, eventType: 'form_submitted' })
  assert.equal(db.tables.journey_events[0].session_id, null)
  assert.equal(db.tables.sessions.find((s) => s.id === OTHER_S).converted, false)
})

test('nobody can post their way to a conversion: it needs a lead from that visit', async () => {
  const db = world()
  assert.equal((await post(event, '/api/tracking/event/', { visitorId: V, sessionId: S, eventType: 'lead_created' })).status, 400, 'lead_created is written by the lead routes only')
  await post(event, '/api/tracking/event/', { visitorId: V, sessionId: S, eventType: 'form_submitted' })
  assert.equal(db.tables.sessions[0].converted, false, 'no lead, no conversion')
  assert.deepEqual(await (await post(identify, '/api/tracking/identify/', { visitorId: V, sessionId: S, email: 'dana@example.com' })).json(), { success: true, converted: false })

  db.tables.leads.push({ id: 'lead-1', session_id: S, email: 'dana@example.com' })
  assert.deepEqual(await (await post(identify, '/api/tracking/identify/', { visitorId: V, sessionId: S, email: 'Dana@Example.com' })).json(), { success: true, converted: true })
  assert.equal(db.tables.sessions[0].converted, true)
  assert.equal((await post(identify, '/api/tracking/identify/', { visitorId: V, sessionId: S, email: 'a@x.com, b@y.com' })).status, 400)
})

test('one IP gets 300 tracking calls in five minutes', async () => {
  world()
  let res
  for (let i = 0; i < 301; i++) res = await post(event, '/api/tracking/event/', { visitorId: V, eventType: 'faq_expanded' })
  assert.equal(res.status, 429)
  assert.equal((await post(event, '/api/tracking/event/', { visitorId: V, eventType: 'faq_expanded' }, { ip: '198.51.100.9' })).status, 200)
})

test('certificate links: the previous secret keeps old links working during a rotation, and removing it revokes them', () => {
  const id = '77777777-7777-4777-8777-777777777777'
  const before = { current: process.env.PDF_SECRET, previous: process.env.PDF_SECRET_PREVIOUS }
  try {
    process.env.PDF_SECRET = 'old-secret'
    delete process.env.PDF_SECRET_PREVIOUS
    const oldLink = certificateToken(id)
    assert.equal(verifyCertificateToken(id, oldLink), true)
    process.env.PDF_SECRET = 'new-secret'
    assert.equal(verifyCertificateToken(id, oldLink), false, 'changing the secret alone revokes every old link')
    process.env.PDF_SECRET_PREVIOUS = 'old-secret'
    assert.equal(verifyCertificateToken(id, oldLink), true, 'with the previous secret set, old links still open')
    assert.equal(verifyCertificateToken(id, certificateToken(id)), true, 'and new links are signed with the new one')
    assert.notEqual(certificateToken(id), oldLink)
    assert.equal(verifyCertificateToken(id, 'x'.repeat(32)), false)
  } finally {
    process.env.PDF_SECRET = before.current
    if (before.previous === undefined) delete process.env.PDF_SECRET_PREVIOUS
    else process.env.PDF_SECRET_PREVIOUS = before.previous
  }
})

test('every event the site\'s own pages send is one the event route records', async () => {
  // The names come from the source, so adding a trackEvent('new_name') without allowing it here
  // fails this test instead of being answered 400 in production and never recorded.
  const { readdirSync, readFileSync, statSync } = await import('node:fs')
  const path = await import('node:path')
  const src = path.resolve(import.meta.dirname, '../../src')
  const files = (dir) => readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    return statSync(full).isDirectory() ? files(full) : /\.tsx?$/.test(name) ? [full] : []
  })
  const sent = new Set()
  for (const file of files(src)) {
    if (file.includes(`${path.sep}app${path.sep}api${path.sep}`)) continue
    for (const [, name] of readFileSync(file, 'utf8').matchAll(/\btrackEvent\(\s*'([a-z_]+)'/g)) sent.add(name)
    for (const [, name] of readFileSync(file, 'utf8').matchAll(/eventType:\s*'([a-z_]+)'/g)) sent.add(name)
  }
  assert.ok(sent.has('form_submitted') && sent.has('warranty_registered') && sent.has('kit_built'), `found: ${[...sent].join(', ')}`)
  const db = world()
  for (const eventType of sent) {
    const res = await post(event, '/api/tracking/event/', { visitorId: V, sessionId: S, eventType, eventData: { order_number: '9001' }, pagePath: '/warranty/' })
    assert.equal(res.status, 200, eventType)
  }
  assert.deepEqual(db.tables.journey_events.map((e) => e.event_type).sort(), [...sent].sort())
})

test('a move from a public page into a private one has to be a full page load (R5)', async () => {
  const { needsFullLoad } = await import('@/lib/tracking/private-paths')
  // The quote builder's own step: /quote/ (public, tags loaded) to the buyer's quote.
  assert.equal(needsFullLoad('/quote/', '/quote/3f9a1c2e5b7d4e8f9a0b1c2d3e4f5a6b/'), true)
  assert.equal(needsFullLoad('/', 'https://crazyseal.com/print/warranty-certificate/abc/?t=1'), true)
  assert.equal(needsFullLoad('/contact/', '/pro/reset/?token=x'), true)
  // Anything else stays a normal move.
  assert.equal(needsFullLoad('/', '/warranty/'), false)
  assert.equal(needsFullLoad('/', '/quote/'), false, 'the public builder itself')
  assert.equal(needsFullLoad('/quote/abc/', '/quote/def/'), false, 'already on a private page: no tags were loaded')
  assert.equal(needsFullLoad('/', 'https://elsewhere.example/quote/abc/'), false, 'another site')
  // The builder never moves into the quote inside the app.
  const { readFileSync } = await import('node:fs')
  const path = await import('node:path')
  const builder = readFileSync(path.resolve(import.meta.dirname, '../../src/components/quotes/PublicQuoteBuilder.tsx'), 'utf8')
  assert.doesNotMatch(builder, /router\.(push|replace)\(\s*json\.url/)
  assert.match(builder, /window\.location\.assign\(json\.url\)/)
})
