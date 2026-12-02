// Which photo links a form may attach (review round 1, R11): only uploads on the media host, under
// the folders /api/upload/presign signs for, or (from the portal) the contractor's own project
// media. A page on crazyseal.com, another contractor's project files, or a link with a query
// string are dropped. And a project upload whose size S3 couldn't confirm stays pending.
import test from 'node:test'
import assert from 'node:assert/strict'

const { uploadUrls } = await import('@/lib/forms/input')
const { photoUrls } = await import('@/lib/contractor/warranties')
const { uploadVerdict } = await import('@/lib/contractor/media-shared')

const MEDIA = 'https://media.crazyseal.com'
const ME = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const PROJECT = '33333333-3333-4333-8333-333333333333'

test('public forms: only files in the upload folders on the media host', () => {
  const ok = [`${MEDIA}/user-uploads/warranty/1764612345678-3f9a1c2e.jpg`, `${MEDIA}/user-uploads/lead-photos/1764612345678-3f9a1c2e.heic`, `${MEDIA}/user-uploads/content-requests/a.png`, `${MEDIA}/user-uploads/warranty/IMG_0042.JPG`]
  const refused = [
    'https://crazyseal.com/contact/',
    'https://www.crazyseal.com/user-uploads/warranty/a.jpg',
    `${MEDIA}/`,
    `${MEDIA}/products/crazy-seal.png`,
    `${MEDIA}/user-uploads/roof-docs/${ME}/report.pdf`,
    `${MEDIA}/user-uploads/projects/${ME}/${PROJECT}/1-a-roof.jpg`,
    `${MEDIA}/user-uploads/warranty/a.jpg?x=1`,
    `${MEDIA}/user-uploads/warranty/a.jpg#x`,
    `${MEDIA}/user-uploads/warranty/sub/a.jpg`,
    `${MEDIA}/user-uploads/warranty/`,
  ]
  assert.deepEqual(uploadUrls([...ok, ...refused]), ok)
})

test('portal forms: also the contractor\'s own project media, never another contractor\'s', () => {
  const mine = `${MEDIA}/user-uploads/projects/${ME}/${PROJECT}/1764612345678-3f9a1c2e-roof_before.jpg`
  const theirs = `${MEDIA}/user-uploads/projects/${OTHER}/${PROJECT}/1764612345678-3f9a1c2e-roof.jpg`
  const upload = `${MEDIA}/user-uploads/warranty/1764612345678-3f9a1c2e.jpg`
  assert.deepEqual(photoUrls([mine, theirs, upload], 30, ME), [mine, upload])
  assert.deepEqual(photoUrls([mine, theirs, upload], 30, null), [upload], 'an account on no team has no project media')
})

test('a project upload is ready only when S3 confirmed it; an unanswered check leaves it pending', () => {
  assert.equal(uploadVerdict(1000, 5000), 'ready')
  assert.equal(uploadVerdict('missing', 5000), 'missing')
  assert.equal(uploadVerdict(6000, 5000), 'too_big')
  assert.equal(uploadVerdict(null, 5000), 'unknown')
})
