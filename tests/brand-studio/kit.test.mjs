// The brand studio's marketing kit (src/lib/brand-studio): the catalog uses Crazy Seal's own
// material and wording, captions carry the contractor's details, the brand falls back sensibly,
// and the server draws real files: a PNG at each format's size, the flyer as a one-page letter
// PDF, and Crazy Seal's brochure with the contractor's details over its "contact your dealer" box.
// Pictures come from a fetch the test controls; nothing reaches the CDN.
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { setup } from '../helpers.mjs'
import { fontWidths } from './font-widths.mjs'

const root = path.resolve(import.meta.dirname, '../..')
// The designs' font files are read from the project root, as on the server.
process.chdir(root)

const { ASSETS, BROCHURES, DESIGNS, END_CARD, FORMATS, VIDEOS, assetsFor, designImages, findAsset } = await import('@/lib/brand-studio/catalog')
const { captionFor, PLATFORMS } = await import('@/lib/brand-studio/captions')
const { brandOfRow, downloadName, studioBrand, webLine, websiteLabel } = await import('@/lib/brand-studio/brand')
const { headlineText, onDark, renderDesign } = await import('@/lib/brand-studio/templates')
const { BrochureUnavailable, brochurePdf, designPng, drawablePicture, fetchableUrl, flyerPdf, forgetFetched, pictureSize, stampPng } = await import('@/lib/brand-studio/render')
const { VIDEO_PACKAGES, vimeoEmbedCode } = await import('@/lib/marketing/video-packages')
const { normalizeWebsite, missingWebsiteColumn } = await import('@/lib/contractor/brand-fields')

const PNG_1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const GIF_1x1 = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
const WEBP_1x1 = Buffer.from('UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=', 'base64')
// A JPEG's start, an APP0 segment, then the frame header: 512 high, 768 wide.
const JPEG_HEAD = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, ...Buffer.alloc(14), 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x00, 0x03, 0x00, ...Buffer.alloc(12)])

const brandInput = (over = {}) => ({
  name: 'Summit RV Roofing',
  segment: 'rv',
  theme: 'seal',
  primary: null,
  accent: null,
  logoUrl: 'https://media.crazyseal.com/site-assets/contractors/c1/logo-1.png',
  tagline: 'RV roofs, sealed for good.',
  phone: '(303) 555-0101',
  email: 'office@summitrv.com',
  website: 'https://summitrvroofing.com',
  slug: 'summit-rv-roofing',
  listed: true,
  city: 'Denver',
  state: 'CO',
  ...over,
})

/** Serves a picture for any image address on Crazy Seal's CDN, and counts what was asked. */
function cdn({ logo = PNG_1x1, logoType = 'image/png', pdf = null } = {}) {
  const asked = []
  forgetFetched()
  setup({
    fetch: (url) => {
      asked.push(url)
      if (url.endsWith('.pdf')) return pdf ? new Response(pdf, { headers: { 'content-type': 'application/pdf' } }) : new Response('gone', { status: 404 })
      if (url.includes('/contractors/')) return logo ? new Response(logo, { headers: { 'content-type': logoType } }) : new Response('gone', { status: 404 })
      if (url.startsWith('https://media.crazyseal.com/')) return new Response(PNG_1x1, { headers: { 'content-type': 'image/png' } })
      return null
    },
  })
  return asked
}

const pngSize = (bytes) => {
  const b = Buffer.from(bytes)
  assert.equal(b.subarray(1, 4).toString(), 'PNG', 'a PNG file')
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) }
}

test('the catalog is Crazy Seal’s own material: unique ids, CDN photos, real brochures and the library’s 21 video ads', () => {
  const ids = ASSETS.map((a) => a.id)
  assert.equal(new Set(ids).size, ids.length, 'ids are unique')
  assert.ok(!ids.includes(END_CARD.id), 'the end card goes with each video, not in the gallery')
  for (const d of DESIGNS) {
    assert.ok(FORMATS[d.format], `${d.id}: a known format`)
    assert.ok(d.photos.length, `${d.id}: has a photo`)
    for (const p of d.photos) assert.match(p.src, /^https:\/\/media\.crazyseal\.com\/site-assets\/wp-media\//, `${d.id}: photos from the marketing library`)
    assert.ok(d.headline[0] && d.kicker && d.application, `${d.id}: has its words`)
    assert.ok(designImages(d).every((u) => u.startsWith('https://media.crazyseal.com/')))
  }
  for (const b of BROCHURES) {
    assert.match(b.pdf, /^https:\/\/media\.crazyseal\.com\/.+\.pdf$/)
    for (const side of b.sides) assert.ok(existsSync(path.join(root, 'public', side)), `${side} is in public/`)
    const { x, y, w, h, page } = b.stamp
    assert.ok(x >= 0 && y >= 0 && x + w <= b.page.width && y + h <= b.page.height && page < b.sides.length, `${b.id}: the box is on the page`)
  }
  assert.equal(VIDEOS.length, 21)
  assert.deepEqual(VIDEOS.map((v) => v.video.vimeoId), VIDEO_PACKAGES.map((p) => p.vimeoId))
  assert.equal(findAsset('rv-flyer')?.kind, 'flyer')
  assert.equal(findAsset(END_CARD.id), END_CARD)
  assert.equal(findAsset('../etc/passwd'), null)
})

test('the library’s video pages keep their embed code (package 2 never had one)', () => {
  assert.equal(vimeoEmbedCode(VIDEO_PACKAGES[1]), null)
  assert.match(vimeoEmbedCode(VIDEO_PACKAGES[0]), /player\.vimeo\.com\/video\/934344415\?.*title="Video Asset 1"/)
})

test('a contractor sees their own kind of roofs first, pieces only for them before ones for any roof', () => {
  const rv = assetsFor('rv')
  const firstOther = rv.findIndex((a) => !a.segments.includes('rv'))
  assert.ok(firstOther > 0 && rv.slice(firstOther).every((a) => !a.segments.includes('rv')))
  assert.equal(rv.length, ASSETS.length, 'nothing is left out')
  const commercialVideos = assetsFor('commercial').filter((a) => a.kind === 'video')
  assert.deepEqual(commercialVideos.slice(0, 9).map((v) => v.video.number), [13, 14, 15, 16, 17, 18, 19, 20, 21], 'commercial ads, then the general ones')
})

test('captions are Crazy Seal’s ad copy with the contractor’s name, phone, roof and web address filled in', () => {
  const brand = studioBrand(brandInput())
  for (const { key } of PLATFORMS) {
    const text = captionFor(key, brand, 'RV roof')
    assert.ok(!text.includes('['), `${key}: no placeholder left`)
    assert.match(text, /Summit RV Roofing/)
    assert.match(text, /\(303\) 555-0101/)
    assert.match(text, /summitrvroofing\.com$/, `${key}: their own website last`)
  }
  assert.match(captionFor('facebook', brand, 'RV roof'), /for your RV roof!/)
  // No phone: "Call us today at [Phone Number] to learn more" reads "Call us today to learn more".
  const noPhone = studioBrand(brandInput({ phone: null, website: null }))
  const text = captionFor('facebook', noPhone, 'RV roof')
  assert.match(text, /Call us today to learn more/)
  assert.match(text, /crazyseal\.com\/contractor\/summit-rv-roofing$/, 'their Crazy Seal page when they have no website')
})

test('the brand falls back sensibly: palette colors, initials, the page only when it’s public, a clean website', () => {
  const b = studioBrand(brandInput({ theme: 'ember', logoUrl: '  ', tagline: '', website: 'https://www.example.com/' }))
  assert.equal(b.primary, '#7a1f2b')
  assert.equal(b.onPrimary, '#ffffff')
  assert.equal(b.logoUrl, null)
  assert.equal(b.initials, 'SR')
  assert.equal(b.tagline, null)
  assert.equal(b.website, 'www.example.com')
  assert.equal(b.pageUrl, 'https://crazyseal.com/contractor/summit-rv-roofing/')
  assert.equal(b.place, 'Denver, CO')
  const unlisted = studioBrand(brandInput({ listed: false, website: null }))
  assert.equal(unlisted.pageUrl, null)
  assert.equal(webLine(unlisted), null)
  assert.equal(websiteLabel('http://foo.com'), 'foo.com')
  assert.equal(downloadName({ name: 'Joe’s Roofing & Co. LLC' }, 'rv-flyer', 'pdf'), 'joe-s-roofing-co-llc-rv-flyer.pdf')
  assert.equal(downloadName({ name: '!!!' }, 'x', 'png'), 'crazy-seal-x.png')
  // A row from before 067 has no website.
  const row = { slug: 's', segment: 'commercial', theme: 'seal', color_primary: '#112233', color_accent: null, logo_url: null, tagline: null, phone: null, email: null, is_listed: false, city: null, state: null }
  assert.equal(brandOfRow(row, 'Acme').website, null)
  assert.equal(brandOfRow(row, 'Acme').primary, '#112233')
})

test('headlines drop their closing full stop, and the flyer’s headline color reads on a dark photo', () => {
  assert.equal(headlineText('sealed for good.'), 'sealed for good')
  assert.equal(headlineText('Every seam,'), 'Every seam,')
  assert.equal(onDark({ primary: '#003365', accent: '#f9ea1c' }), '#f9ea1c')
  assert.equal(onDark({ primary: '#f9ea1c', accent: '#003365' }), '#f9ea1c', 'a dark accent falls back to a light main color')
  assert.equal(onDark({ primary: '#003365', accent: '#1d4433' }), '#ffffff')
})

test('a website is kept only when it’s a web address', () => {
  assert.equal(normalizeWebsite(''), null)
  assert.equal(normalizeWebsite('  '), null)
  assert.equal(normalizeWebsite('yourcompany.com'), 'https://yourcompany.com')
  assert.equal(normalizeWebsite('http://Example.com/'), 'http://example.com')
  assert.equal(normalizeWebsite('https://shop.example.com/roofs?x=1'), 'https://shop.example.com/roofs?x=1')
  for (const bad of ['javascript:alert(1)', 'not a website', 'mailto:me@example.com', 'localhost', 'https://user:pw@example.com', 'ftp://example.com', 'x'.repeat(201)]) {
    assert.equal(normalizeWebsite(bad), undefined, bad)
  }
  assert.equal(missingWebsiteColumn({ code: '42703', message: 'column contractors.website does not exist' }), true)
  assert.equal(missingWebsiteColumn({ code: 'PGRST204', message: "Could not find the 'website' column of 'contractors' in the schema cache" }), true)
  assert.equal(missingWebsiteColumn({ code: '42703', message: 'column contractors.tagline does not exist' }), false)
  assert.equal(missingWebsiteColumn(null), false)
})

test('only https addresses on a named public host are fetched', () => {
  assert.ok(fetchableUrl('https://media.crazyseal.com/a.png'))
  assert.ok(fetchableUrl('https://cdn.example.co.uk/logo.webp'))
  for (const bad of ['http://media.crazyseal.com/a.png', 'https://169.254.169.254/latest', 'https://localhost/a.png', 'https://[::1]/a.png', 'https://intranet/a.png', 'https://a.internal/x', 'https://u:p@example.com/a.png', 'https://example.com:8443/a.png', 'not a url']) {
    assert.equal(fetchableUrl(bad), null, bad)
  }
})

test('picture sizes are read from PNG, GIF, WebP and JPEG headers', () => {
  assert.deepEqual(pictureSize(PNG_1x1), { width: 1, height: 1 })
  assert.deepEqual(pictureSize(GIF_1x1), { width: 1, height: 1 })
  assert.deepEqual(pictureSize(WEBP_1x1), { width: 1, height: 1 })
  assert.deepEqual(pictureSize(JPEG_HEAD), { width: 768, height: 512 })
  assert.equal(pictureSize(Buffer.from('<svg></svg>')), null)
})

test('the browser preview and the download are the same element', () => {
  const brand = studioBrand(brandInput())
  const ren = { font: 'x', src: (u) => u, logoAspect: 2 }
  for (const d of [...DESIGNS, END_CARD]) {
    const el = renderDesign(d, brand, ren)
    assert.equal(el.props.asset, d)
    assert.equal(el.props.k, 1)
  }
})

test('every design draws as a PNG at its format’s size, with the contractor’s logo or their initials', async () => {
  const asked = cdn()
  const brand = studioBrand(brandInput())
  for (const d of [...DESIGNS, END_CARD]) {
    const size = pngSize(await designPng(d, brand))
    assert.deepEqual(size, { width: FORMATS[d.format].width, height: FORMATS[d.format].height }, d.id)
  }
  assert.ok(asked.some((u) => u.includes('/contractors/c1/logo-1.png')), 'their logo was drawn')
  // A logo that won't load leaves their initials; the file is still made.
  cdn({ logo: null })
  assert.deepEqual(pngSize(await designPng(DESIGNS[0], brand)), { width: 1080, height: 1080 })
  // An SVG logo (never uploaded, but an admin could type one) is refused, not fetched into the file.
  cdn({ logo: Buffer.from('<svg/>'), logoType: 'image/svg+xml' })
  assert.deepEqual(pngSize(await designPng(DESIGNS[1], studioBrand(brandInput({ logoUrl: 'https://media.crazyseal.com/site-assets/contractors/c1/logo-2.svg' })))), { width: 1080, height: 1080 })
})

test('the flyer comes as a one-page letter PDF', async () => {
  cdn()
  const flyer = DESIGNS.find((d) => d.kind === 'flyer')
  const doc = await PDFDocument.load(await flyerPdf(flyer, studioBrand(brandInput())))
  assert.equal(doc.getPageCount(), 1)
  assert.deepEqual(doc.getPage(0).getSize(), { width: 612, height: 792 })
  assert.equal(doc.getTitle(), 'RV roof flyer - Summit RV Roofing')
})

test('a brochure is Crazy Seal’s PDF with the contractor’s details laid over its box; a changed layout isn’t stamped blind', async () => {
  const source = await PDFDocument.create()
  source.addPage([792, 612])
  source.addPage([792, 612])
  const bytes = await source.save()
  for (const b of BROCHURES) {
    cdn({ pdf: bytes })
    const out = await PDFDocument.load(await brochurePdf(b, studioBrand(brandInput())))
    assert.equal(out.getPageCount(), 2, `${b.id}: both sides`)
    const xobjects = out.getPage(b.stamp.page).node.normalizedEntries().XObject
    assert.equal(xobjects?.keys().length, 1, `${b.id}: one picture on the side with the box`)
    assert.equal(out.getPage(b.stamp.page === 0 ? 1 : 0).node.normalizedEntries().XObject?.keys().length ?? 0, 0, `${b.id}: the other side untouched`)
  }
  // A brochure that was redone at another size.
  const other = await PDFDocument.create()
  other.addPage([612, 792])
  other.addPage([612, 792])
  cdn({ pdf: await other.save() })
  await assert.rejects(brochurePdf(BROCHURES[0], studioBrand(brandInput())), BrochureUnavailable)
  // The CDN is down.
  cdn({ pdf: null })
  await assert.rejects(brochurePdf(BROCHURES[1], studioBrand(brandInput())), BrochureUnavailable)
})

const sharp = (await import('sharp')).default
const { fetchPicture } = await import('@/lib/brand-studio/render')
const { BADGE } = await import('@/lib/brand-studio/brand')

/** Pure red pixels in a PNG (the end card's colors are navy and yellow, so only a red logo makes them). */
async function redPixels(png) {
  const { data, info } = await sharp(Buffer.from(png)).raw().toBuffer({ resolveWithObject: true })
  let n = 0
  for (let i = 0; i < data.length; i += info.channels) if (data[i] > 200 && data[i + 1] < 60 && data[i + 2] < 60) n++
  return n
}

test('a logo is drawn whether it was uploaded as PNG, JPEG, WebP or GIF', async () => {
  const red = sharp({ create: { width: 120, height: 60, channels: 3, background: '#ff0000' } })
  const files = {
    'image/png': await red.clone().png().toBuffer(),
    'image/jpeg': await red.clone().jpeg().toBuffer(),
    'image/webp': await red.clone().webp().toBuffer(),
    'image/gif': await red.clone().gif().toBuffer(),
  }
  for (const [type, logo] of Object.entries(files)) {
    cdn({ logo, logoType: type })
    const png = await designPng(END_CARD, studioBrand(brandInput({ logoUrl: `https://media.crazyseal.com/site-assets/contractors/c1/logo.${type.split('/')[1]}` })))
    assert.ok((await redPixels(png)) > 20_000, `${type}: the logo's pixels are on the card`)
  }
  // And with no logo at all, none (the initials are in the accent color).
  cdn({ logo: null })
  assert.equal(await redPixels(await designPng(END_CARD, studioBrand(brandInput()))), 0)
})

test('a logo labeled as the wrong kind of file is drawn all the same, and one cut off part-way gives way to the initials', async () => {
  const red = sharp({ create: { width: 120, height: 60, channels: 3, background: '#ff0000' } })
  const png = await red.clone().png().toBuffer()
  const jpeg = await red.clone().jpeg().toBuffer()
  const webp = await red.clone().webp().toBuffer()
  const quiet = [console.error, console.warn]
  console.error = () => {}
  console.warn = () => {}
  try {
    // A browser labels an upload by its name: a PNG saved as logo.jpg arrives as a JPEG.
    for (const [logo, servedAs, what] of [
      [png, 'image/jpeg', 'a PNG served as a JPEG'],
      [webp, 'image/jpeg', 'a WebP served as a JPEG'],
      [jpeg, 'image/png', 'a JPEG served as a PNG'],
      [webp, 'image/png', 'a WebP served as a PNG'],
      [png, 'image/jpg', 'a PNG served as image/jpg'],
      [jpeg, 'binary/octet-stream', 'a JPEG served as octet-stream'],
    ]) {
      cdn({ logo, logoType: servedAs })
      const brand = studioBrand(brandInput({ logoUrl: 'https://media.crazyseal.com/site-assets/contractors/c1/logo-1.png' }))
      assert.ok((await redPixels(await designPng(END_CARD, brand))) > 20_000, `${what}: drawn on the end card`)
      assert.ok((await redPixels(await stampPng(BROCHURES[0], brand, 2))) > 100, `${what}: drawn in the brochure box`)
    }
    // Cut off part-way: the file is still made, with the initials.
    const cutOff = await sharp({ create: { width: 400, height: 200, channels: 3, background: '#ff0000' } }).png({ compressionLevel: 0 }).toBuffer()
    cdn({ logo: cutOff.subarray(0, Math.floor(cutOff.length / 2)), logoType: 'image/png' })
    const brand = studioBrand(brandInput({ logoUrl: 'https://media.crazyseal.com/site-assets/contractors/c1/logo-2.png' }))
    const card = await designPng(END_CARD, brand)
    assert.deepEqual(pngSize(card), { width: 1920, height: 1080 })
    assert.equal(await redPixels(card), 0, 'no half a logo')
  } finally {
    ;[console.error, console.warn] = quiet
  }
})

test('a logo that can’t be fetched or read gives way to the initials in the brochures too', async () => {
  const cutOff = await sharp({ create: { width: 400, height: 200, channels: 3, background: '#ff0000' } }).png({ compressionLevel: 0 }).toBuffer()
  const source = await PDFDocument.create()
  source.addPage([792, 612])
  source.addPage([792, 612])
  const pdf = await source.save()
  const quiet = [console.error, console.warn]
  console.error = () => {}
  console.warn = () => {}
  try {
    for (const [logo, what] of [
      [null, 'a logo address that answers 404'],
      [new TextEncoder().encode('<html>not a picture</html>'), 'an address that isn’t a picture'],
      [cutOff.subarray(0, Math.floor(cutOff.length / 2)), 'a logo cut off part-way'],
    ]) {
      cdn({ logo, logoType: 'image/png', pdf })
      const brand = studioBrand(brandInput({ logoUrl: 'https://media.crazyseal.com/site-assets/contractors/c1/logo-3.png' }))
      for (const b of BROCHURES) {
        const stamp = await stampPng(b, brand, 2)
        assert.deepEqual(pngSize(stamp), { width: Math.round(b.stamp.w * 2), height: Math.round(b.stamp.h * 2) }, `${what}: ${b.id}`)
        assert.equal(await redPixels(stamp), 0, `${what}: ${b.id} has no half a logo`)
        assert.ok((await brochurePdf(b, brand)).byteLength > 0, `${what}: ${b.id}'s PDF is made`)
      }
    }
  } finally {
    ;[console.error, console.warn] = quiet
  }
})

test('a phone photo used as a logo is turned the way its camera says, as a browser shows it', async () => {
  // Stored 400 × 200 with "turn 90°" in its camera details: shown 200 × 400.
  const photo = await sharp({ create: { width: 400, height: 200, channels: 3, background: '#ff0000' } }).jpeg().withMetadata({ orientation: 6 }).toBuffer()
  const out = await drawablePicture(new Uint8Array(photo), { reencode: true })
  assert.deepEqual(pictureSize(out.bytes), { width: 200, height: 400 })
})

test('a picture’s kind is read from its bytes, not its label', () => {
  assert.equal(pictureType(PNG_1x1), 'image/png')
  assert.equal(pictureType(GIF_1x1), 'image/gif')
  assert.equal(pictureType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg')
  assert.equal(pictureType(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ')), 'image/webp')
  assert.equal(pictureType(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')), null)
  assert.equal(pictureType(new Uint8Array([])), null)
})

test('only a contractor Crazy Seal lists is called certified', () => {
  assert.equal(studioBrand(brandInput()).badge, BADGE.certified)
  assert.equal(studioBrand(brandInput({ listed: false })).badge, BADGE.plain)
  assert.equal(BADGE.plain, 'Crazy Seal installer')
})

test('a picture is read only up to its cap, and one that failed isn’t asked for again straight away', async () => {
  let calls = 0
  forgetFetched()
  setup({
    fetch: (url) => {
      calls++
      if (url.endsWith('/huge.png')) {
        // 7 MB with no length given: the reader stops at 6 MB.
        const chunk = new Uint8Array(1024 * 1024)
        let sent = 0
        return new Response(new ReadableStream({ pull: (c) => (sent++ < 7 ? c.enqueue(chunk) : c.close()) }), { headers: { 'content-type': 'image/png' } })
      }
      return new Response('nope', { status: 500 })
    },
  })
  const warn = console.warn
  console.warn = () => {}
  try {
    assert.equal(await fetchPicture('https://media.crazyseal.com/huge.png'), null)
    assert.equal(await fetchPicture('https://media.crazyseal.com/down.png'), null)
    assert.equal(await fetchPicture('https://media.crazyseal.com/down.png'), null)
  } finally {
    console.warn = warn
  }
  assert.equal(calls, 2, 'the failed address was remembered, not fetched again')
})

const { fitWidth, textUnits, unbreakable } = await import('@/lib/brand-studio/templates')
const { pictureType } = await import('@/lib/brand-studio/picture-type')

test('text is sized to the room it has: full size when it fits, smaller when not, never below 45%', () => {
  assert.equal(fitWidth('Summit RV Roofing', 40, 2000), 40)
  const long = 'crazyseal.com/contractor/southwest-commercial-roofing-coatings-group'
  assert.ok(fitWidth(long, 22, 700) < 22)
  assert.ok(Math.abs(fitWidth(long, 22, 700) * textUnits(long) - 700) < 1, 'it fills the width')
  // Capitals and wide letters take more room than narrow ones, so a name in capitals gets a smaller size.
  assert.ok(textUnits('BLUE RIDGE RV ROOFING') > textUnits('Blue Ridge RV Roofing'))
  assert.ok(textUnits('MMMM') > textUnits('iiii') * 2)
  assert.ok(fitWidth('BLUE RIDGE RV ROOFING & REPAIR', 40, 600) < fitWidth('Blue Ridge RV Roofing & Repair', 40, 600))
  assert.equal(fitWidth(long, 22, 10), 22 * 0.45)
  const name = 'Southwest Commercial Roofing & Coatings Group'
  assert.ok(fitWidth(name, 40, 500, 2) > fitWidth(name, 40, 500), 'two lines give more room')
  assert.ok(Math.abs(fitWidth(long, 22, 400, 2) - fitWidth(long, 22, 400)) < 0.01, 'a word with no spaces can’t wrap')
  assert.equal(fitWidth(null, 22, 400), 22)
})

test('the width of text is never under what the font really draws, so sized text isn’t cut off', () => {
  const fonts = ['Medium', 'Bold', 'ExtraBold'].map((w) => fontWidths(path.join(root, `src/lib/brand-studio/fonts/PlusJakartaSans-${w}.ttf`)))
  const real = (text) => Math.max(...fonts.map((width) => width(text)))
  // Every character a name, phone or address is typed with, and the others the table lists.
  for (let c = 0x20; c <= 0x7e; c++) {
    const ch = String.fromCharCode(c)
    assert.ok(textUnits(ch) >= real(ch), `${JSON.stringify(ch)}: ${textUnits(ch)} < ${real(ch)}`)
    assert.ok(textUnits(ch) <= real(ch) * 1.03 + 0.002, `${JSON.stringify(ch)} counted far too wide`)
  }
  for (const ch of '’‘“”–—·•…®©™°') assert.ok(textUnits(ch) >= real(ch), ch)
  assert.ok(textUnits('é') >= real('é') && textUnits('Ñ') >= real('Ñ'), 'accented letters count as their plain letter')
  // The names, phones and addresses that were cut off when letters were counted by kind.
  for (const text of [
    'crazyseal.com/contractor/top-notch-roofing-coatings-of-ohio',
    'crazyseal.com/contractor/southwest-commercial-roofing-coatings-group',
    'Ask Good Wood Roofing & Waterproofing Co for a quote',
    'GOOD WOOD ROOFING & WATERPROOFING CO',
    'TOP NOTCH ROOFING & COATINGS OF OHIO',
    'Ask WOW! ROOF COATINGS for a quote',
    '1-800-GOT-ROOF (468-7663)',
    '(800) 600-0000',
    'Call (205) 555-0101 #22',
    'www.moog-quogue-hvac-roofing-number-one.com',
    'O’Brien & Sons Roofing · Denver, CO',
  ]) {
    assert.ok(textUnits(text) >= real(text), `${text}: counted ${textUnits(text).toFixed(2)}, draws ${real(text).toFixed(2)}`)
    // Each letter counts at its widest weight (Medium's 0 is wider than ExtraBold's), so a few percent over.
    assert.ok(textUnits(text) <= real(text) * 1.07, `${text}: counted far too wide`)
  }
})

test('a name sized for two lines really wraps into two, measured with the font itself, whatever its words', () => {
  const font = fontWidths(path.join(root, 'src/lib/brand-studio/fonts/PlusJakartaSans-ExtraBold.ttf'))
  // How the renderer wraps: word after word, a word that doesn't fit starting the next line.
  const linesAt = (text, size, width) => {
    let lines = 1
    let line = 0
    for (const word of text.split(/\s+/).filter(Boolean)) {
      const w = font(word) * size
      if (w > width) return Infinity
      if (line === 0) line = w
      else if (line + font(' ') * size + w <= width) line += font(' ') * size + w
      else {
        lines += 1
        line = w
      }
    }
    return lines
  }
  const names = [
    'PROFESSIONAL WATERPROOFING CONTRACTORS',
    'NORTHWESTERN WEATHERPROOFING INCORPORATED',
    'MOUNTAIN STATES COMMERCIAL ROOFING SYSTEMS',
    'Pennsylvania Weatherproofing Solutions',
    'SOUTHWEST COMMERCIAL ROOFING & COATINGS GROUP',
    'Blue Ridge RV Roofing & Repair',
    'O’Brien & Sons Roofing',
    'Summit RV Roofing',
    'WOW! ROOF COATINGS',
  ]
  // Each two-line name's size and the widths its box can have: the Facilities box, the wide post, the
  // square posts' contact block, the story and the flyer's header.
  const boxes = [[11, [110, 130, 160]], [30, [300, 380, 464]], [40, [560, 700, 820]], [48, [700, 800, 936]], [52, [560, 760, 1117]]]
  for (const text of names) {
    for (const [size, widths] of boxes) {
      for (const width of widths) {
        const fit = fitWidth(text, size, width, 2)
        assert.ok(fit > size * 0.45, `${text} at ${size} in ${width}: only fits at the smallest size`)
        assert.ok(linesAt(text, fit, width) <= 2, `${text} at ${size} in ${width}: ${linesAt(text, fit, width)} lines at ${fit.toFixed(1)}`)
      }
    }
  }
  // The renderer keeps brackets and punctuation with their word even across a space, so they count as one piece.
  assert.deepEqual(unbreakable('AAA Roofing ( Commercial ) Division'), ['AAA', 'Roofing', '( Commercial )', 'Division'])
  assert.deepEqual(unbreakable('Smith Roofing , Inc .'), ['Smith', 'Roofing ,', 'Inc .'])
  assert.ok(fitWidth('AAA Roofing ( Commercial ) Division', 12, 150, 2) <= fitWidth('AAA Roofing (Commercial) Division', 12, 150, 2) + 0.01)
  // Three long words that would wrap to three lines at full size are made smaller instead.
  assert.equal(linesAt('NORTHWESTERN WEATHERPROOFING INCORPORATED', 12, 150), 3)
  assert.ok(fitWidth('NORTHWESTERN WEATHERPROOFING INCORPORATED', 12, 150, 2) < 12)
  // The flyer's header (214 high) holds a two-line name at its largest and a two-line tagline at its largest.
  assert.ok(2 * 52 * 1.08 + 8 + 2 * 22 * 1.2 < 214)
})

test('every piece draws for a company with no website of its own and a long name (the page address stands in)', async () => {
  cdn()
  for (const name of ['Summit RV Roofing', 'Blue Ridge RV Roofing & Repair', 'Southwest Commercial Roofing & Coatings Group']) {
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    const brand = studioBrand(brandInput({ name, slug, website: null }))
    assert.equal(webLine(brand), `crazyseal.com/contractor/${slug}`)
    for (const d of [...DESIGNS, END_CARD]) assert.deepEqual(pngSize(await designPng(d, brand)), { width: FORMATS[d.format].width, height: FORMATS[d.format].height }, `${name}: ${d.id}`)
    for (const b of BROCHURES) assert.deepEqual(pngSize(await stampPng(b, brand, 2)), { width: Math.round(b.stamp.w * 2), height: Math.round(b.stamp.h * 2) }, `${name}: ${b.id}`)
  }
})

test('a huge logo is scaled down before it is drawn, and a small PNG is left as it is', async () => {
  const huge = await sharp({ create: { width: 4000, height: 300, channels: 3, background: '#ff0000' } }).png().toBuffer()
  const out = await drawablePicture(new Uint8Array(huge))
  assert.deepEqual(pictureSize(out.bytes), { width: 1600, height: 120 })
  const small = new Uint8Array(await sharp({ create: { width: 300, height: 100, channels: 3, background: '#ff0000' } }).png().toBuffer())
  assert.equal((await drawablePicture(small)).bytes, small)
  assert.notEqual((await drawablePicture(small, { reencode: true })).bytes, small, 'a logo is always made afresh')
  const errors = console.error
  console.error = () => {}
  try {
    assert.equal(await drawablePicture(new Uint8Array([1, 2, 3])), null, 'not a picture')
  } finally {
    console.error = errors
  }
})

const { bandLayout, accentText, contrast } = await import('@/lib/brand-studio/templates')
const { PicturesUnavailable } = await import('@/lib/brand-studio/render')

test('a contact block always leaves the name room: the widest logo and a two-number phone', () => {
  const brand = studioBrand(brandInput({ name: 'Southwest Commercial Roofing & Coatings Group', phone: '303-555-0101 or 720-555-0199', website: null, slug: 'southwest-commercial-roofing-coatings-group' }))
  const ren = { font: 'x', src: (u) => u, logoAspect: 6 }
  const row = { width: 988, logo: 120, pill: 32, padX: 22, gap: 22, web: 22 }
  const l = bandLayout(brand, ren, 1, row)
  assert.ok(l.nameWidth >= 600, `the name keeps ${l.nameWidth}px beside a 6:1 logo`)
  assert.ok(l.callWidth <= row.width * 0.55 + 1, 'the phone pill stays within 55% of its row')
  assert.ok(l.siteWidth >= row.width * 0.4, 'the web address gets the rest')
  assert.ok(l.pillFont < 32 && l.pillFont > 14, 'a long phone gets smaller type, not a wider pill')
  // A plain phone stays at full size.
  assert.equal(bandLayout(studioBrand(brandInput()), ren, 1, row).pillFont, 32)
})

test('accent text that wouldn’t read on the main color falls back to the main color’s ink', () => {
  assert.ok(contrast('#ffffff', '#000000') > 20)
  assert.equal(accentText(studioBrand(brandInput())), '#f9ea1c', 'Crazy Seal yellow on navy reads')
  const same = studioBrand(brandInput({ primary: '#7a1f2b', accent: '#7a1f2b' }))
  assert.equal(accentText(same), same.onPrimary)
  const pale = studioBrand(brandInput({ primary: '#ffffff', accent: '#f9ea1c' }))
  assert.equal(accentText(pale), pale.onPrimary, 'yellow on white falls back')
})

test('a download with Crazy Seal’s photos unreachable isn’t made with holes in it', async () => {
  forgetFetched()
  setup({ fetch: (url) => (url.includes('/contractors/') ? new Response(PNG_1x1, { headers: { 'content-type': 'image/png' } }) : new Response('down', { status: 503 })) })
  const warn = console.warn
  console.warn = () => {}
  try {
    await assert.rejects(designPng(DESIGNS[0], studioBrand(brandInput())), PicturesUnavailable)
  } finally {
    console.warn = warn
  }
})
