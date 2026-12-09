// The brand studio's server side with a signed-in team member: who can download the kit
// (/api/portal/brand/assets/<id>/, anyone with Resources), who can publish the brand (saveBrand,
// owners and admins), the new website field, and saving before migration 067 adds the column.
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { request, setup } from '../helpers.mjs'

process.chdir(path.resolve(import.meta.dirname, '../..'))

const { GET: asset } = await import('@/app/api/portal/brand/assets/[id]/route')
const { saveBrand } = await import('@/lib/contractor/brand-actions')
const { createSession } = await import('@/lib/pro/auth')
const { forgetFetched } = await import('@/lib/brand-studio/render')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')

const US = '11111111-1111-4111-8111-111111111111'
const PNG_1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

const contractor = (over = {}) => ({
  id: US,
  slug: 'roadside-rv-repair',
  segment: 'rv',
  company: 'Roadside RV Repair',
  first_name: 'Chase',
  last_name: 'Stiver',
  email: 'office@roadsiderv.com',
  phone: '(205) 555-0101',
  theme: 'seal',
  color_primary: null,
  color_accent: null,
  logo_url: null,
  tagline: null,
  website: null,
  city: 'Birmingham',
  state: 'AL',
  is_listed: true,
  edited_fields: [],
  import_key: 'rv:office@roadsiderv.com:al',
  shopify_customer_ids: [],
  unlinked_customer_ids: [],
  created_at: '2024-01-01T00:00:00Z',
  updated_at: '2024-01-01T00:00:00Z',
  ...over,
})

async function world({ role = 'owner', row = contractor(), pdf = null } = {}) {
  resetLocalRateLimits()
  forgetFetched()
  const db = setup({
    tables: {
      pro_users: [{ id: 'pro-1', email: 'chase@roadsiderv.com', display_name: 'Chase Stiver', shopify_customer_id: null, password_hash: 'x', created_at: '2024-01-01' }],
      pro_sessions: [],
      pro_magic_links: [],
      contractors: [row],
      contractor_members: [{ pro_user_id: 'pro-1', contractor_id: US, role, status: 'active' }],
      contractor_activity: [],
      rate_limits: [],
    },
    fetch: (url) => {
      if (url.endsWith('.pdf')) return pdf ? new Response(pdf, { headers: { 'content-type': 'application/pdf' } }) : null
      if (url.startsWith('https://media.crazyseal.com/')) return new Response(PNG_1x1, { headers: { 'content-type': 'image/png' } })
      return null
    },
  })
  globalThis.__cs.cookies.set('cs_pro_session', await createSession('pro-1'))
  return db
}

const get = (id, query = '') => asset(request(`/api/portal/brand/assets/${id}/${query}`), { params: Promise.resolve({ id }) })

test('anyone on the team with Resources downloads the kit with the company’s brand on it', async () => {
  for (const role of ['owner', 'admin', 'sales_manager', 'sales_rep', 'operations']) {
    await world({ role })
    const res = await get('rv-before-after')
    assert.equal(res.status, 200, role)
    assert.equal(res.headers.get('content-type'), 'image/png')
    assert.equal(res.headers.get('content-disposition'), 'attachment; filename="roadside-rv-repair-rv-before-after.png"')
    assert.equal(res.headers.get('cache-control'), 'private, no-store')
  }
})

test('the kit is for signed-in team members, and only for pieces it has, in the forms it has', async () => {
  await world()
  globalThis.__cs.cookies.clear()
  assert.equal((await get('rv-before-after')).status, 403, 'signed out')
  await world()
  assert.equal((await get('nothing-like-this')).status, 404)
  assert.equal((await get('video-1')).status, 404, 'a video is Vimeo’s file, not drawn here')
  assert.equal((await get('rv-before-after', '?format=pdf')).status, 400, 'a post is a picture')
  const flyer = await get('rv-flyer', '?format=pdf')
  assert.equal(flyer.status, 200)
  assert.equal(flyer.headers.get('content-type'), 'application/pdf')
  assert.equal((await get('video-end-card')).status, 200, 'each video’s end card')
})

test('a brochure is always a PDF, and says plainly when Crazy Seal’s copy can’t be reached', async () => {
  const source = await PDFDocument.create()
  source.addPage([792, 612])
  source.addPage([792, 612])
  await world({ pdf: await source.save() })
  const ok = await get('rv-brochure')
  assert.equal(ok.status, 200)
  assert.equal(ok.headers.get('content-type'), 'application/pdf')
  await world({ pdf: null })
  const errors = []
  const original = console.error
  console.error = (...a) => errors.push(a.join(' '))
  try {
    const res = await get('facilities-brochure')
    assert.equal(res.status, 502)
    assert.match((await res.json()).error, /brochure can’t be reached/)
  } finally {
    console.error = original
  }
  assert.ok(errors.some((e) => e.includes('facilities-brochure')), 'logged')
})

test('each company gets 120 files every ten minutes', async () => {
  await world()
  globalThis.__cs.db.tables.rate_limits = []
  // The 120 before this one, counted without drawing them.
  const { hit } = await import('@/lib/security/rate-limit')
  await hit('brand-asset', `contractor:${US}`, 600, 120)
  const res = await get('rv-before-after')
  assert.equal(res.status, 429)
  assert.ok(Number(res.headers.get('retry-after')) > 0)
})

const brand = (over = {}) => ({ theme: 'forest', primary: '', accent: '#ff8800', logoUrl: '', tagline: 'RV roofs done right', phone: '205 555 0199', website: 'roadsiderv.com', ...over })

test('an owner publishes the brand: the website is saved as a web address, the phone stays theirs after an import', async () => {
  const db = await world()
  const r = await saveBrand(brand())
  assert.equal(r.ok, true)
  assert.equal(r.message, 'Brand published to your page and your marketing kit.')
  const row = db.tables.contractors[0]
  assert.equal(row.website, 'https://roadsiderv.com')
  assert.equal(row.theme, 'forest')
  assert.equal(row.color_accent, '#ff8800')
  assert.equal(row.phone, '(205) 555-0199')
  assert.deepEqual(row.edited_fields, ['phone'], 'the phone is a dealer-list field; the website is not')
  assert.equal(r.saved.website, 'https://roadsiderv.com')
  assert.match(db.tables.contractor_activity[0].summary, /updated your brand: .*website/)
  // Saving the same again changes nothing.
  assert.equal((await saveBrand(brand())).message, 'No changes to save.')
  // Clearing it.
  assert.equal((await saveBrand(brand({ website: '' }))).ok, true)
  assert.equal(db.tables.contractors[0].website, null)
})

test('a bad website is refused, and an older caller that sends none leaves it alone', async () => {
  const db = await world({ row: contractor({ website: 'https://keep.example.com' }) })
  const bad = await saveBrand(brand({ website: 'javascript:alert(1)' }))
  assert.equal(bad.ok, false)
  assert.match(bad.error, /web address/)
  assert.equal(db.tables.contractors[0].website, 'https://keep.example.com')
  const { website, ...older } = brand()
  assert.ok(website)
  assert.equal((await saveBrand(older)).ok, true)
  assert.equal(db.tables.contractors[0].website, 'https://keep.example.com')
})

test('a new logo must be one the Upload button made; a logo Crazy Seal set elsewhere stays', async () => {
  const db = await world()
  for (const logoUrl of ['https://images.example.com/logo.png', 'https://media.crazyseal.com.example.com/logo.png', 'https://media.crazyseal.com:8443/logo.png']) {
    const r = await saveBrand(brand({ logoUrl }))
    assert.equal(r.ok, false, logoUrl)
    assert.match(r.error, /Upload your logo/)
  }
  assert.equal(db.tables.contractors[0].theme, 'seal', 'nothing saved')
  const uploaded = 'https://media.crazyseal.com/site-assets/contractors/c1/logo-1.png'
  assert.equal((await saveBrand(brand({ logoUrl: uploaded }))).ok, true)
  assert.equal(db.tables.contractors[0].logo_url, uploaded)
  // Set by Crazy Seal from somewhere else: saving the rest of the brand leaves it as it is.
  const other = await world({ row: contractor({ logo_url: 'https://www.example.com/their-logo.png' }) })
  assert.equal((await saveBrand(brand({ logoUrl: 'https://www.example.com/their-logo.png' }))).ok, true)
  assert.equal(other.tables.contractors[0].logo_url, 'https://www.example.com/their-logo.png')
  assert.equal(other.tables.contractors[0].theme, 'forest')
})

test('only owners and admins publish the brand', async () => {
  for (const role of ['sales_manager', 'sales_rep', 'operations']) {
    const db = await world({ role })
    const r = await saveBrand(brand())
    assert.equal(r.ok, false, role)
    assert.match(r.error, /role can’t do that/)
    assert.equal(db.tables.contractors[0].theme, 'seal')
  }
  for (const role of ['owner', 'admin']) {
    await world({ role })
    assert.equal((await saveBrand(brand())).ok, true, role)
  }
})

test('before 067 is applied, the brand still saves without the website, and says so', async () => {
  const db = await world()
  const warnings = []
  const original = console.warn
  console.warn = (...a) => warnings.push(a.join(' '))
  // PostgREST refuses a read and a write that name a column it doesn't have.
  db.missingColumns = { contractors: ['website'] }
  db.hooks.before.push(({ table, op, query }) => {
    if (table === 'contractors' && op === 'select' && String(query.columns).includes('website')) {
      query.failWith = { code: '42703', message: 'column contractors.website does not exist' }
    }
  })
  try {
    const r = await saveBrand(brand())
    assert.equal(r.ok, true, r.error)
    assert.match(r.message, /website couldn’t be saved yet/)
    const row = db.tables.contractors[0]
    assert.equal(row.theme, 'forest')
    assert.equal('website' in row ? row.website : null, null)
    assert.equal(r.saved.website, '')
  } finally {
    console.warn = original
  }
  assert.ok(warnings.some((w) => w.includes('067_contractor_website.sql not applied')), 'logged')
})

test('a website column that goes away between the read and the write still saves the rest', async () => {
  const db = await world()
  const original = console.warn
  console.warn = () => {}
  db.missingColumns = { contractors: ['website'] } // refuses the write only; the read here still works
  try {
    const r = await saveBrand(brand())
    assert.equal(r.ok, true, r.error)
    assert.match(r.message, /website couldn’t be saved yet/)
    assert.equal(db.tables.contractors[0].theme, 'forest')
    assert.equal(db.tables.contractors[0].website, null)
    assert.doesNotMatch(db.tables.contractor_activity.at(-1).summary, /website/, 'the log names only what was saved')
  } finally {
    console.warn = original
  }
})

test('when Crazy Seal’s photos can’t be reached, the download says to try again', async () => {
  await world()
  globalThis.fetch = async () => new Response('down', { status: 503 })
  const quiet = [console.error, console.warn]
  console.error = () => {}
  console.warn = () => {}
  try {
    const res = await get('rv-before-after')
    assert.equal(res.status, 502)
    assert.match((await res.json()).error, /photos can’t be reached right now. Try again/)
  } finally {
    ;[console.error, console.warn] = quiet
  }
})
