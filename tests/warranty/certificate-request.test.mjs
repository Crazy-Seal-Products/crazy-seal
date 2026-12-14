// The old /pdf/<feed>/<entry>/ links and their replacement: a certificate link is only ever emailed
// to the address its registration was made with, and nothing says whether a number or an email is
// on file. (Blocker 2 of the 2026-12 review.)
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, post, request, runAfter, mail } from '../helpers.mjs'

process.env.PDF_SECRET = 'test-pdf-secret'
process.env.NEXT_PUBLIC_SITE_URL = 'https://crazyseal.com'

const { GET: legacyPdf } = await import('@/app/pdf/[pdfId]/[entryId]/[[...rest]]/route')
const { POST: requestLink } = await import('@/app/api/warranty/certificate/route')
const { verifyCertificateToken } = await import('@/lib/warranty/certificate')
const { CERTIFICATE_REQUEST_ANSWER } = await import('@/lib/warranty/certificate-request')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')

const RUTH = '11111111-1111-4111-8111-111111111111'
const RUTH_2 = '22222222-2222-4222-8222-222222222222'
const DANA = '33333333-3333-4333-8333-333333333333'

function world() {
  resetLocalRateLimits()
  return setup({
    tables: {
      warranty_registrations: [
        // Approved: registered before the warranty review began (migration 060 counted them approved).
        { id: RUTH, name: 'Ruth Carter', email: 'ruth@example.com', order_number: '#5001', gf_entry_id: 17879, created_at: '2021-04-02T00:00:00Z', status: 'approved' },
        { id: RUTH_2, name: 'Ruth Carter', email: 'ruth@example.com', order_number: '#7002', gf_entry_id: null, created_at: '2026-10-05T00:00:00Z', status: 'approved' },
        { id: DANA, name: 'Dana Lopez', email: 'dana@example.com', order_number: '#5002', gf_entry_id: 17880, created_at: '2021-04-03T00:00:00Z', status: 'approved' },
        { id: '44444444-4444-4444-8444-444444444444', name: 'GF Entry #9', email: 'unknown@legacy.import', order_number: null, gf_entry_id: 9, created_at: '2019-01-01T00:00:00Z', status: 'approved' },
      ],
      outbox: [],
    },
    unique: { outbox: [['dedupe_key']] },
  })
}

const open = (entry) => legacyPdf(request(`/pdf/5ee8e8d1cf096/${entry}/`), { params: Promise.resolve({ pdfId: '5ee8e8d1cf096', entryId: String(entry) }) })
const ask = (body, opts) => post(requestLink, '/api/warranty/certificate/', { turnstile_token: 'ok', ...body }, opts)
const linksIn = (message) => [...message.html.matchAll(/href="([^"]*\/print\/warranty-certificate\/[^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'))

test('an old link never opens a certificate, and a real entry number looks the same as a made-up one', async () => {
  const db = world()
  const real = await open(17879)
  const fake = await open(123456)
  assert.equal(real.status, 302)
  assert.equal(real.headers.get('location'), 'https://crazyseal.com/warranty/certificate/?entry=17879')
  assert.equal(fake.headers.get('location'), 'https://crazyseal.com/warranty/certificate/?entry=123456')
  for (const res of [real, fake]) assert.ok(!res.headers.get('location').includes('/print/'), 'no signed certificate link is handed out')
  assert.equal(db.log.length, 0, 'the route does not even look the number up')
  assert.equal((await open('abc')).headers.get('location'), 'https://crazyseal.com/warranty/certificate/')
  assert.equal((await open('17879"><script>')).headers.get('location'), 'https://crazyseal.com/warranty/certificate/')
})

test('the right email gets the certificate link, sent to the address on the registration', async () => {
  world()
  const res = await ask({ email: ' Ruth@Example.com ', entry: 17879 })
  assert.equal(res.status, 200)
  assert.equal((await res.json()).message, CERTIFICATE_REQUEST_ANSWER)
  assert.equal(mail().length, 0, 'nothing is looked up or sent until after the response')
  await runAfter()
  assert.equal(mail().length, 1)
  assert.equal(mail()[0].to, 'ruth@example.com')
  const links = linksIn(mail()[0])
  assert.equal(links.length, 1, 'only the registration for that entry number')
  const url = new URL(links[0])
  assert.equal(url.pathname, `/print/warranty-certificate/${RUTH}/`)
  assert.ok(verifyCertificateToken(RUTH, url.searchParams.get('t')), 'the link is a valid signed certificate link')
})

test('without an entry number, every certificate registered to that email is in the one email', async () => {
  world()
  await ask({ email: 'ruth@example.com' })
  await runAfter()
  assert.equal(mail().length, 1)
  assert.deepEqual(linksIn(mail()[0]).map((l) => new URL(l).pathname).sort(), [`/print/warranty-certificate/${RUTH}/`, `/print/warranty-certificate/${RUTH_2}/`].sort())
})

test('a number that isn\'t this address\'s gets the address its own certificates, and never anyone else\'s', async () => {
  world()
  // Dana's number with Ruth's email, then a number nobody has: Ruth is emailed Ruth's two certificates.
  for (const [i, entry] of [17880, 999999].entries()) {
    assert.equal((await ask({ email: 'ruth@example.com', entry }, { ip: `198.51.100.${60 + i}` })).status, 200)
  }
  await runAfter()
  assert.equal(mail().length, 2)
  for (const m of mail()) {
    assert.equal(m.to, 'ruth@example.com')
    assert.deepEqual(linksIn(m).map((l) => new URL(l).pathname).sort(), [`/print/warranty-certificate/${RUTH}/`, `/print/warranty-certificate/${RUTH_2}/`].sort())
    assert.ok(!m.html.includes(DANA), 'nothing of the certificate that number belongs to')
  }
})

test('a wrong email and an email with no registration get the same answer as a match, and no email', async () => {
  world()
  const answers = []
  for (const body of [
    { email: 'eve@example.com', entry: 17879 }, // someone else's entry number
    { email: 'nobody@example.com' },
    { email: 'nobody@example.com', entry: 999999 },
    { email: 'unknown@legacy.import', entry: 9 }, // the placeholder on imports with no email
  ]) {
    const res = await ask(body, { ip: `198.51.100.${answers.length + 1}` })
    answers.push([res.status, await res.text()])
  }
  await runAfter()
  assert.equal(mail().length, 0)
  assert.equal(new Set(answers.map((a) => a.join('|'))).size, 1, 'identical status and body every time')
  // ...and identical to a request that does match.
  const match = await ask({ email: 'dana@example.com', entry: 17880 }, { ip: '198.51.100.50' })
  assert.equal([match.status, await match.text()].join('|'), answers[0].join('|'))
})

test('an address is emailed at most twice a day, so the form cannot be used to fill an inbox', async () => {
  world()
  for (let i = 0; i < 5; i++) {
    const res = await ask({ email: 'ruth@example.com' }, { ip: `198.51.100.${i + 1}` })
    assert.equal(res.status, 200, 'the answer does not change')
    await runAfter()
  }
  assert.equal(mail().length, 2)
})

test('a repeat request while the email is still waiting to go is answered by that email, not a second one (R14)', async () => {
  const db = world()
  globalThis.__cs.mailFails = true
  const quiet = console.error
  console.error = () => {}
  try {
    for (let i = 0; i < 4; i++) {
      await ask({ email: 'ruth@example.com' }, { ip: `198.51.100.${20 + i}` })
      await runAfter()
    }
  } finally {
    console.error = quiet
  }
  assert.equal(db.tables.outbox.length, 1, 'one email waiting, however often she asks')
  // It gives up for good: that doesn't use up her day.
  Object.assign(db.tables.outbox[0], { status: 'dead' })
  globalThis.__cs.mailFails = false
  await ask({ email: 'ruth@example.com' }, { ip: '198.51.100.30' })
  await runAfter()
  await ask({ email: 'ruth@example.com' }, { ip: '198.51.100.31' })
  await runAfter()
  assert.equal(mail().length, 2, 'the two that went are her two for the day')
})

test('every certificate on the address is in the email, and an address saved in capitals still matches (R14)', async () => {
  const db = world()
  for (let i = 0; i < 12; i++) {
    db.tables.warranty_registrations.push({ id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(i).padStart(12, '0')}`, name: 'Mo Many', email: i % 2 ? 'Mo.Many@Example.com' : 'mo.many@example.com', order_number: `#80${i}`, gf_entry_id: null, created_at: `2025-0${(i % 9) + 1}-01T00:00:00Z`, status: 'approved' })
  }
  db.tables.warranty_registrations.push({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', name: 'Not Mo', email: 'mo.many@example.com.evil', order_number: '#1', created_at: '2025-01-01T00:00:00Z', status: 'approved' })
  await ask({ email: 'MO.MANY@example.com' }, { ip: '198.51.100.40' })
  await runAfter()
  assert.equal(mail().length, 1)
  assert.equal(mail()[0].to, 'mo.many@example.com')
  assert.equal(linksIn(mail()[0]).length, 12, 'all twelve, not the newest ten')
  assert.ok(!mail()[0].html.includes('bbbbbbbb-bbbb-4bbb-8bbb-000000000001'))
})

test('the form is limited per IP, needs Turnstile and a single valid email', async () => {
  world()
  assert.equal((await ask({ email: 'a@x.com, b@y.com' })).status, 400)
  assert.equal((await ask({ email: 'ruth@example.com', turnstile_token: '' })).status, 403)
  assert.equal((await ask({ email: 'ruth@example.com', website: 'http://spam.example' })).status, 200)
  await runAfter()
  assert.equal(mail().length, 0, 'the honeypot looks successful and sends nothing')
  world()
  for (let i = 0; i < 5; i++) assert.equal((await ask({ email: `guess${i}@example.com` })).status, 200)
  assert.equal((await ask({ email: 'ruth@example.com' })).status, 429)
})

test('warranty review: a registration still under review is not in the email; it is sent when it is approved', async () => {
  const db = world()
  db.tables.warranty_registrations.push(
    { id: '55555555-5555-4555-8555-555555555555', name: 'Ruth Carter', email: 'ruth@example.com', order_number: '#9001', gf_entry_id: null, created_at: '2026-12-08T00:00:00Z', status: 'submitted', review_required: true },
    { id: '66666666-6666-4666-8666-666666666666', name: 'Ruth Carter', email: 'ruth@example.com', order_number: '#9002', gf_entry_id: null, created_at: '2026-12-08T01:00:00Z', status: 'flagged', review_required: true },
  )
  await ask({ email: 'ruth@example.com' })
  await runAfter()
  const [sent] = mail()
  const links = linksIn(sent)
  assert.equal(links.length, 2, 'only the two approved certificates')
  assert.ok(links.every((l) => l.includes(RUTH) || l.includes(RUTH_2)))
  assert.ok(!sent.html.includes('#9001') && !sent.html.includes('#9002'))

  assert.match(sent.html, /still reviewing 2 more registrations for this address/)

  // Only registrations under review: the page says the same as always, and the email says it's being
  // reviewed (no certificate link), with the link to add what the reviewer asked for.
  const db2 = world()
  db2.tables.warranty_registrations.push(
    { id: '77777777-7777-4777-8777-777777777777', name: 'New Person', email: 'new@example.com', order_number: '1', gf_entry_id: null, created_at: '2026-12-08T00:00:00Z', status: 'submitted', review_required: true },
    { id: '88888888-8888-4888-8888-888888888888', name: 'New Person', email: 'new@example.com', order_number: '2', gf_entry_id: null, created_at: '2026-12-08T01:00:00Z', status: 'flagged', review_required: true },
  )
  const res = await ask({ email: 'new@example.com' })
  assert.equal((await res.json()).message, CERTIFICATE_REQUEST_ANSWER)
  await runAfter()
  const [reviewing] = mail()
  assert.equal(reviewing.subject, 'Your Crazy Seal warranty is being reviewed')
  assert.equal(linksIn(reviewing).length, 0, 'no certificate link')
  assert.match(reviewing.html, /\/warranty\/more-info\/88888888-8888-4888-8888-888888888888\//)
  assert.ok(!reviewing.html.includes('77777777-7777-4777-8777-777777777777'), 'no add-photos link where nothing was asked for')
  assert.equal(db2.tables.outbox[0].topic, 'warranty.review_status')
  assert.ok(!/24 hours|within|business days|shortly|soon/i.test(reviewing.html))
})
