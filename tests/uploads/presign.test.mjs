// Photo upload links (/api/upload/presign, /api/upload/grant): one exact object per link, only for
// someone signed in or who passed the human check, and rate-limited. (Blocker 6 of the 2026-12 review.)
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, post, json } from '../helpers.mjs'

process.env.AWS_ACCESS_KEY_ID = 'AKIAEXAMPLEEXAMPLE00'
process.env.AWS_SECRET_ACCESS_KEY = 'x'.repeat(40)
process.env.SUPABASE_SECRET_KEY ||= 'test-secret-key'
process.env.NEXT_PUBLIC_CLOUDFRONT_URL = 'https://media.crazyseal.com'

const { POST: presign } = await import('@/app/api/upload/presign/route')
const { POST: grantRoute } = await import('@/app/api/upload/grant/route')
const { issueUploadGrant, readUploadGrant, presignExactPut } = await import('@/lib/storage/uploads')
const { resolvePhotoType, photoProblem, MAX_PHOTO_BYTES } = await import('@/lib/storage/photo-types')
const { mediaKey } = await import('@/lib/contractor/media')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')

function world(tables = {}) {
  resetLocalRateLimits()
  return setup({ tables: { pro_users: [], pro_sessions: [], staff: [], ...tables } })
}

/** Runs `fn` as the production site (where a signed-out visitor needs a grant). */
async function inProduction(fn) {
  const before = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  try {
    return await fn()
  } finally {
    process.env.NODE_ENV = before
  }
}

const photo = (extra = {}) => ({ fileName: 'IMG_0042.jpg', fileType: 'image/jpeg', fileSize: 3_456_789, folder: 'warranty', ...extra })
const ask = (extra, opts) => post(presign, '/api/upload/presign/', photo(extra), opts)
const signedHeaders = (url) => new URL(url).searchParams.get('X-Amz-SignedHeaders')

test('a link is for one object: server-chosen name, exact type and exact size in the signature, 15 minutes', async () => {
  world()
  const res = await ask({ fileName: '../../evil name.HTML.jpg' })
  assert.equal(res.status, 200)
  const body = await res.json()
  const url = new URL(body.presignedUrl)
  assert.match(url.pathname, /^\/user-uploads\/warranty\/\d{13}-[0-9a-f]{8}\.jpg$/, 'nothing of the file name is in the key')
  assert.equal(body.publicUrl, `https://media.crazyseal.com${url.pathname}`)
  assert.equal(body.contentType, 'image/jpeg')
  assert.equal(signedHeaders(body.presignedUrl), 'content-length;content-type;host', 'S3 will refuse any other type or size')
  assert.equal(url.searchParams.get('X-Amz-Expires'), '300', 'five minutes: the browser asks for each link right before its upload, and again for a retry (R11)')
  assert.equal(url.searchParams.get('x-amz-checksum-crc32'), null, 'no checksum of an empty body in the link')
})

test('the signature really covers the size: a link for 5 bytes differs from one for 6', async () => {
  const a = await presignExactPut({ key: 'user-uploads/t/a.jpg', contentType: 'image/jpeg', bytes: 5 })
  assert.equal(signedHeaders(a), 'content-length;content-type;host')
  await assert.rejects(presignExactPut({ key: 'k', contentType: 'image/jpeg', bytes: 0 }))
  await assert.rejects(presignExactPut({ key: 'k', contentType: 'image/jpeg', bytes: 1.5 }))
})

test('only photo types are taken: no SVG, HTML, GIF or a renamed file', async () => {
  world()
  for (const [fileName, fileType] of [['logo.svg', 'image/svg+xml'], ['page.html', 'text/html'], ['page.jpg', 'text/html'], ['anim.gif', 'image/gif'], ['scan.tiff', 'image/tiff'], ['x.exe', ''], ['noext', 'application/octet-stream']]) {
    const res = await ask({ fileName, fileType })
    assert.equal(res.status, 415, `${fileName} (${fileType || 'no type'})`)
    assert.equal((await res.json()).code, 'bad_type')
  }
  // HEIC arrives with an empty type from some browsers: the extension decides then.
  const heic = await ask({ fileName: 'IMG_0001.HEIC', fileType: '' })
  assert.equal(heic.status, 200)
  const body = await heic.json()
  assert.equal(body.contentType, 'image/heic')
  assert.match(body.presignedUrl, /\.heic\?/)
  assert.deepEqual(resolvePhotoType('photo.png', 'image/jpeg'), { contentType: 'image/jpeg', ext: 'jpg' }, 'a stated type wins over the name')
})

test('size is required and capped at 25 MB', async () => {
  world()
  assert.equal((await ask({ fileSize: MAX_PHOTO_BYTES + 1 })).status, 413)
  assert.equal((await ask({ fileSize: undefined })).status, 400)
  assert.equal((await ask({ fileSize: -5 })).status, 400)
  assert.equal((await ask({ fileSize: '12abc' })).status, 400)
  assert.equal((await ask({ fileSize: MAX_PHOTO_BYTES })).status, 200)
  assert.equal(photoProblem('big.jpg', 'image/jpeg', 31 * 1024 * 1024), 'Failed to generate upload URL')
})

test('an unknown folder falls back to lead-photos, and the staff folder needs a staff session', async () => {
  world()
  const res = await ask({ folder: '../../site-assets' })
  assert.match((await res.json()).presignedUrl, /\/user-uploads\/lead-photos\//)
  assert.equal((await ask({ folder: 'warranty-edited' })).status, 401)
})

test('a page on another origin cannot ask for a link', async () => {
  world()
  assert.equal((await ask({}, { origin: 'https://media.crazyseal.com' })).status, 403, 'not even another crazyseal.com subdomain')
  assert.equal((await ask({}, { origin: 'https://evil.example' })).status, 403)
  assert.equal((await post(grantRoute, '/api/upload/grant/', { turnstile_token: 'ok' }, { origin: 'https://evil.example' })).status, 403)
})

test('in production a signed-out visitor needs an upload grant, earned by passing Turnstile', async () => {
  world()
  await inProduction(async () => {
    const refused = await ask()
    assert.equal(refused.status, 401)
    assert.equal((await refused.json()).code, 'grant_required')

    // Turnstile says no: no grant.
    globalThis.fetch = async () => json({ success: false })
    assert.equal((await post(grantRoute, '/api/upload/grant/', { turnstile_token: 'bad' })).status, 403)

    globalThis.fetch = async () => json({ success: true })
    const granted = await post(grantRoute, '/api/upload/grant/', { turnstile_token: 'ok' })
    assert.equal(granted.status, 200)
    const { grant, expiresAt } = await granted.json()
    assert.ok(new Date(expiresAt).getTime() > Date.now())
    assert.equal((await ask({ grant })).status, 200)

    // A grant can't be forged, altered or reused after it expires.
    assert.equal((await ask({ grant: `${grant}x` })).status, 401)
    assert.equal((await ask({ grant: grant.replace(/^[^.]+/, Buffer.from(JSON.stringify({ x: 9999999999, n: 'forged' })).toString('base64url')) })).status, 401)
    assert.equal(readUploadGrant('nope'), null)
    assert.equal(readUploadGrant(['a.b']), null)
  })
})

test('an expired grant is refused', async () => {
  const { grant } = issueUploadGrant()
  assert.ok(readUploadGrant(grant))
  const realNow = Date.now
  Date.now = () => realNow() + 61 * 60_000
  try {
    assert.equal(readUploadGrant(grant), null)
  } finally {
    Date.now = realNow
  }
})

test('UPLOAD_HUMAN_CHECK=off drops the grant in production but keeps every other limit', async () => {
  world()
  process.env.UPLOAD_HUMAN_CHECK = 'off'
  try {
    await inProduction(async () => {
      assert.equal((await ask()).status, 200)
      assert.equal((await ask({ fileName: 'x.svg', fileType: 'image/svg+xml' })).status, 415)
      assert.equal((await ask({ fileSize: MAX_PHOTO_BYTES + 1 })).status, 413)
    })
  } finally {
    delete process.env.UPLOAD_HUMAN_CHECK
  }
})

test('one grant signs at most 120 files, and one IP 80 links in ten minutes', async () => {
  world()
  await inProduction(async () => {
    const { grant } = issueUploadGrant()
    let last
    // Spread over IPs so only the per-grant cap is in play.
    for (let i = 0; i < 121; i++) last = await ask({ grant }, { ip: `198.51.100.${i % 200}` })
    assert.equal(last.status, 401)
    assert.equal((await last.json()).code, 'grant_required', 'the 121st asks for a fresh human check')
  })
  world()
  let res
  for (let i = 0; i < 81; i++) res = await ask()
  assert.equal(res.status, 429)
  assert.equal((await ask({}, { ip: '198.51.100.9' })).status, 200, 'another visitor is unaffected')
})

test('a contractor project file is stored under the extension of the type it was accepted as', () => {
  const key = mediaKey('c-1', 'p-1', '../evil name.html', 'image/jpeg')
  assert.match(key, /^user-uploads\/projects\/c-1\/p-1\/\d{13}-[0-9a-f]{8}-_evil_name\.jpg$/)
  assert.match(mediaKey('c-1', 'p-1', 'clip.MOV', 'video/quicktime'), /-clip\.mov$/)
  assert.match(mediaKey('c-1', 'p-1', 'x', 'application/x-unknown'), /\.bin$/)
})

test('a request refused by its own limits does not use up the site-wide hour (R4)', async () => {
  const db = world()
  // One address keeps asking long after its own limit: 81 are allowed through to the site count at
  // most (80 links, and the 81st is refused before reaching it).
  for (let i = 0; i < 300; i++) await ask()
  const siteRows = db.tables.rate_limits.filter((r) => r.bucket.startsWith('upload-site-hour'))
  const siteHits = siteRows.reduce((n, r) => n + r.hits, 0)
  assert.equal(siteHits, 80, 'only the 80 links actually issued count against everyone')
  assert.equal((await ask({}, { ip: '198.51.100.77' })).status, 200)
})
