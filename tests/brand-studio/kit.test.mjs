// The brand studio's marketing kit (src/lib/brand-studio): white-label, so every piece speaks
// for the contractor and names Crazy Seal only in its faint "Powered by Crazy Seal" line; the
// photos and claims are Crazy Seal's own, captions carry the contractor's details, the brand falls
// back sensibly, and the server draws real files: a PNG at each format's size and the flyer as a
// one-page letter PDF. Pictures come from a fetch the test controls; nothing reaches the CDN.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { setup } from '../helpers.mjs'
import { fontWidths } from './font-widths.mjs'

const root = path.resolve(import.meta.dirname, '../..')
// The designs' font files are read from the project root, as on the server.
process.chdir(root)

const { ASSETS, DESIGNS, FORMATS, assetsFor, designImages, findAsset, flyerLead, flyerSteps } = await import('@/lib/brand-studio/catalog')
const { captionFor, PLATFORMS } = await import('@/lib/brand-studio/captions')
const { POWERED_BY, brandOfRow, downloadName, pageBlurb, studioBrand, webLine, websiteLabel } = await import('@/lib/brand-studio/brand')
const { headlineText, onDark, renderDesign } = await import('@/lib/brand-studio/templates')
const { designPng, drawablePicture, fetchableUrl, flyerPdf, forgetFetched, pictureSize } = await import('@/lib/brand-studio/render')
const { normalizeWebsite, missingWebsiteColumn } = await import('@/lib/contractor/brand-fields')
const { SEGMENT_COPY } = await import('@/lib/contractors/content')
const { renderToStaticMarkup } = await import('react-dom/server')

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

/** Serves a picture for any image address on Crazy Seal's CDN (the photos a green pixel), and counts what was asked. */
function cdn({ logo = PNG_1x1, logoType = 'image/png' } = {}) {
  const asked = []
  forgetFetched()
  setup({
    fetch: (url) => {
      asked.push(url)
      if (url.includes('/contractors/')) return logo ? new Response(logo, { headers: { 'content-type': logoType } }) : new Response('gone', { status: 404 })
      if (url.startsWith('https://media.crazyseal.com/')) return new Response(PNG_1x1, { headers: { 'content-type': 'image/png' } })
      return null
    },
  })
  return asked
}

// Photos with Crazy Seal lettered on them: the restaurant drawings ("PHASE 1", "COMPLETED CRAZY SEAL
// ROOF") and the ones named for Crazy Seal. A white-label piece or page never uses them.
const LETTERED = /Restaurant-Phase|Crazy-Seal/i

// Every photo the kit and the contractor pages may use, each looked at by eye on 2026-12-09: roofs,
// with no Crazy Seal name, logo or shirt as they're used (BEFORE / AFTER labels are fine; the bucket
// on Dallas-Behrens-Full is plain black; Non-RV-Sunroom-1 has labelled cans at its top left, so it's
// only ever drawn cropped from the bottom, which a test below checks). The installation photos
// (045-Caulk-Seams, 049-Patch-After, 100-Roller and the like) show Crazy Seal's shirt and packaging,
// so they aren't here. A new photo is looked at before it's added.
const PHOTOS_CHECKED = new Set(
  [
    '2019/07/Antennae-After-2-1024x683.jpg',
    '2019/07/Antennae-Before-2-1024x683.jpg',
    '2019/07/Skylight-Solar-After-1024x683.jpg',
    '2019/07/Skylight-Solar-Before-1024x683.jpg',
    '2019/07/Square-Monaco-Front-to-Back.jpg',
    '2019/07/Square-Winnebago-Arial-Before-After.jpg',
    '2019/07/Termination-Bar-After-1-1024x683.jpg',
    '2019/07/Vent-After-1-1024x683.jpg',
    '2019/07/Vent-Before-1-1024x683.jpg',
    '2019/07/Winnebago-After-1-1024x1024.jpg',
    '2019/07/Winnebago-Before-1-1024x1024.jpg',
    '2019/09/Dallas-Behrens-Full.jpg',
    '2019/09/Darrell-Cove-After-1.jpg',
    '2022/01/Center-Full-2-After-1024x576.jpg',
    '2022/01/Center-Full-2-Before-1024x576.jpg',
    '2022/01/Full-1-After-Line-0-1024x576.jpg',
    '2022/01/Full-1-Before-1-Line-0-1024x576.jpg',
    '2022/01/Left-1-After-Square-1024x1024.jpg',
    '2022/01/Left-1-Before-Square-1024x1024.jpg',
    '2022/01/Non-RV-Sunroom-1.jpg',
    '2022/01/Right-1-After-Square-1024x1024.jpg',
    '2022/01/Right-1-Before-Square-1024x1024.jpg',
  ].map((p) => `https://media.crazyseal.com/site-assets/wp-media/${p}`),
)

const pngSize = (bytes) => {
  const b = Buffer.from(bytes)
  assert.equal(b.subarray(1, 4).toString(), 'PNG', 'a PNG file')
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) }
}

test('the catalog is the contractor’s own: unique ids, Crazy Seal’s CDN photos, and no brochures, videos or Crazy Seal wording', () => {
  const ids = ASSETS.map((a) => a.id)
  assert.equal(new Set(ids).size, ids.length, 'ids are unique')
  assert.equal(ASSETS.length, 13)
  for (const d of DESIGNS) {
    assert.ok(['post', 'wide', 'story', 'flyer'].includes(d.kind), `${d.id}: a design, not one of Crazy Seal's own brochures or videos`)
    assert.ok(FORMATS[d.format], `${d.id}: a known format`)
    assert.ok(d.photos.length, `${d.id}: has a photo`)
    for (const p of d.photos) {
      assert.match(p.src, /^https:\/\/media\.crazyseal\.com\/site-assets\/wp-media\//, `${d.id}: photos from the marketing library`)
      assert.doesNotMatch(p.src, LETTERED, `${d.id}: a photo with Crazy Seal lettered on it`)
      assert.ok(PHOTOS_CHECKED.has(p.src), `${d.id}: ${p.src} hasn't been checked for Crazy Seal's name, logo or packaging`)
      if (p.src.includes('Non-RV-Sunroom-1')) assert.equal(p.focus, 'bottom', `${d.id}: the sunroom photo is cropped from the bottom, leaving out its labelled cans`)
    }
    assert.ok(d.headline[0] && d.kicker && d.application, `${d.id}: has its words`)
    assert.deepEqual(designImages(d), [...new Set(d.photos.map((p) => p.src))], `${d.id}: only its photos are fetched (no Crazy Seal logo)`)
    const words = [d.title, d.description, d.kicker, ...d.headline, ...d.points, d.application]
    if (d.kind === 'flyer') words.push(flyerLead(d, 'Acme Roofing'), flyerSteps(d).heading, ...flyerSteps(d).steps.flatMap((x) => [x.title, x.body]))
    for (const w of words) assert.doesNotMatch(w, /crazy ?seal/i, `${d.id}: “${w}”`)
  }
  assert.equal(findAsset('rv-flyer')?.kind, 'flyer')
  for (const gone of ['video-end-card', 'rv-brochure', 'facilities-brochure', 'video-1']) assert.equal(findAsset(gone), null, gone)
  assert.equal(findAsset('../etc/passwd'), null)
})

test('the contractor’s page speaks for them: its shared words never name Crazy Seal, nor do its photos', () => {
  for (const [segment, copy] of Object.entries(SEGMENT_COPY)) {
    const photos = [copy.heroShot.before, copy.heroShot.after, ...copy.steps.map((x) => x.image), ...copy.gallery.flatMap((g) => [g.before, g.after])]
    for (const src of photos) {
      assert.doesNotMatch(src, LETTERED, `${segment}: ${src}`)
      assert.ok(PHOTOS_CHECKED.has(src), `${segment}: ${src} hasn't been checked for Crazy Seal's name, logo or packaging`)
    }
    const words = [copy.eyebrow, copy.service, ...copy.heroLines, copy.lead('Acme Roofing'), ...copy.trust, ...copy.marquee, copy.servicesHeading, ...copy.services.flatMap((x) => [x.title, x.body]), copy.why.heading, ...[copy.why.usual, copy.why.seamless].flatMap((x) => [x.title, ...x.points]), copy.stepsHeading, ...copy.steps.flatMap((x) => [x.title, x.body]), ...copy.traits, copy.galleryHeading, ...copy.faq('Acme Roofing').flatMap((f) => [f.q, f.a]), copy.closing]
    for (const w of words) assert.doesNotMatch(w, /crazy ?seal/i, `${segment}: “${w}”`)
    // The photo at the top is one made for the brand studio (no brand or lettering), in public/.
    assert.match(copy.heroPhoto, /^\/brand-studio\/preview\/[\w-]+\.jpg$/, `${segment}: ${copy.heroPhoto}`)
    assert.ok(fs.existsSync(path.join(root, 'public', copy.heroPhoto)), `${segment}: ${copy.heroPhoto} is in public/`)
  }
})

test('a shared link to the contractor’s page previews as theirs: its own title, description and site name, never Crazy Seal’s', async () => {
  const { contractorPageMetadata } = await import('@/lib/contractors/page-metadata')
  for (const [segment, logoUrl] of [['rv', 'https://media.crazyseal.com/site-assets/contractors/c1/logo-1.png'], ['commercial', null]]) {
    const m = contractorPageMetadata({ name: 'Summit Roofing', slug: 'summit-roofing', segment, brand: { theme: 'seal', primary: null, accent: null, logoUrl, tagline: null } })
    // Its own openGraph and twitter replace the root layout's (Crazy Seal's) rather than inherit them.
    assert.ok(m.openGraph && m.twitter, `${segment}: sets its own link preview`)
    assert.equal(m.openGraph.siteName, 'Summit Roofing')
    assert.equal(m.openGraph.title, m.title.absolute)
    assert.equal(m.twitter.title, m.title.absolute)
    assert.equal(m.keywords, null, 'the site’s keywords (which name Crazy Seal) cleared')
    assert.deepEqual(m.robots, { index: false, follow: true })
    assert.doesNotMatch(JSON.stringify(m), /crazy ?seal(?!\.com)/i, `${segment}: never names Crazy Seal`)
    assert.equal(Boolean(m.openGraph.images), Boolean(logoUrl), `${segment}: their logo is the picture when they have one`)
    // Its own icons replace the root layout's (Crazy Seal's icon.png and apple-icon.png).
    assert.deepEqual(m.icons, { icon: [{ url: '/contractor/summit-roofing/icon/', type: 'image/png', sizes: '64x64' }] })
  }
})

test('a contractor sees their own kind of roofs first, pieces only for them before ones for any roof', () => {
  const rv = assetsFor('rv')
  const firstOther = rv.findIndex((a) => !a.segments.includes('rv'))
  assert.ok(firstOther > 0 && rv.slice(firstOther).every((a) => !a.segments.includes('rv')))
  assert.equal(rv.length, ASSETS.length, 'nothing is left out')
  const commercial = assetsFor('commercial')
  assert.ok(commercial[0].segments.includes('commercial'))
  const posts = commercial.filter((a) => a.kind === 'post' && a.segments.includes('commercial'))
  assert.ok(posts.findIndex((a) => a.segments.length > 1) > posts.findIndex((a) => a.segments.length === 1), 'their own posts before the ones for any roof')
})

test('captions speak for the contractor, with their name, phone, roof and web address filled in and no Crazy Seal', () => {
  const brand = studioBrand(brandInput())
  for (const { key } of PLATFORMS) {
    const text = captionFor(key, brand, 'RV roof')
    assert.ok(!text.includes('['), `${key}: no placeholder left`)
    assert.doesNotMatch(text, /crazy ?seal(?!\.com)/i, `${key}: never names Crazy Seal`)
    assert.match(text, /Summit RV Roofing/)
    assert.match(text, /\(303\) 555-0101/)
    assert.match(text, /summitrvroofing\.com$/, `${key}: their own website last`)
  }
  assert.match(captionFor('facebook', brand, 'RV roof'), /^Now offering a seamless silicone membrane for your RV roof!/)
  const anyRoof = DESIGNS.find((d) => d.id === 'rv-traits')
  assert.match(captionFor('facebook', brand, anyRoof.application), /membrane for your RV or building!/, 'the post for any roof doesn’t say “for your roof”')
  // No phone: "Call us today at [Phone Number] to learn more" reads "Call us today to learn more".
  const noPhone = studioBrand(brandInput({ phone: null, website: null }))
  const text = captionFor('facebook', noPhone, 'RV roof')
  assert.match(text, /Call us today to learn more/)
  assert.match(text, /crazyseal\.com\/contractor\/summit-rv-roofing$/, 'their page’s address when they have no website')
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
  assert.equal(downloadName({ name: '!!!' }, 'x', 'png'), 'marketing-x.png')
  assert.equal(studioBrand(brandInput({ name: '!!!' })).initials, '!', 'a name with no letters keeps its first mark, never Crazy Seal’s CS')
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
  for (const d of DESIGNS) {
    const el = renderDesign(d, brand, ren)
    assert.equal(el.props.asset, d)
    assert.equal(el.props.k, 1)
  }
})

test('every design draws as a PNG at its format’s size, with the contractor’s logo or their initials', async () => {
  const asked = cdn()
  const brand = studioBrand(brandInput())
  for (const d of DESIGNS) {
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
  assert.equal(doc.getCreator(), 'Summit RV Roofing', 'the PDF’s properties speak for them too')
  assert.equal(doc.getAuthor(), 'Summit RV Roofing')
})

test('their page’s address (crazyseal.com/contractor/…) is never the bold accent line; their own website can be', () => {
  const ren = { font: 'x', src: (u) => u, logoAspect: 2 }
  const accent = '#f9ea1c'
  const styleOf = (html, text) => {
    const m = new RegExp(`style="([^"]*)"[^>]*>${text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}`).exec(html)
    return m?.[1] ?? null
  }
  for (const d of DESIGNS) {
    const page = renderToStaticMarkup(renderDesign(d, studioBrand(brandInput({ phone: null, website: null })), ren))
    const pageStyle = styleOf(page, 'crazyseal.com/contractor/')
    assert.ok(pageStyle, `${d.id}: the page address is printed`)
    assert.ok(!pageStyle.includes(accent) && !pageStyle.includes('font-weight:800'), `${d.id}: the page address stays quiet (${pageStyle})`)
    const own = renderToStaticMarkup(renderDesign(d, studioBrand(brandInput({ phone: null })), ren))
    assert.ok(styleOf(own, 'summitrvroofing.com')?.includes(accent), `${d.id}: their own website leads when there’s no phone`)
  }
})

test('the flyer’s footer keeps a long page address readable beside a long phone (under the phone when it must)', () => {
  const ren = { font: 'x', src: (u) => u, logoAspect: 2 }
  const flyer = DESIGNS.find((d) => d.id === 'rv-flyer')
  const brand = studioBrand(brandInput({ name: 'Southwest Commercial Roofing & Coatings Group', slug: 'southwest-commercial-roofing-coatings-group', website: null, phone: '303-555-0101 or 720-555-0199 ext 22' }))
  const html = renderToStaticMarkup(renderDesign(flyer, brand, ren))
  const style = new RegExp('style="([^"]*)"[^>]*>crazyseal\\.com/contractor/southwest').exec(html)?.[1] ?? ''
  const size = Number(/font-size:([\d.]+)px/.exec(style)?.[1])
  assert.ok(size >= 24 * 0.75, `the address is ${size}px (at least 18)`)
})

test('a contractor page’s tab icon is their initials on their accent color, or a plain tile when the page isn’t found', async () => {
  const { pageIconElement } = await import('@/lib/contractors/page-icon')
  const html = renderToStaticMarkup(pageIconElement({ name: 'Ébano & Sons Roofing', brand: { theme: 'forest', primary: null, accent: '#f4a259', logoUrl: null, tagline: null } }))
  assert.match(html, />ES</)
  assert.match(html, /background-color:#f4a259/)
  assert.doesNotMatch(renderToStaticMarkup(pageIconElement(null)), />[A-Z]/, 'no letters for a page that isn’t there')
  assert.match(renderToStaticMarkup(pageIconElement({ name: '!!!', brand: { theme: 'seal', primary: null, accent: null, logoUrl: null, tagline: null } })), />!</, 'never Crazy Seal’s CS')
  // A name with no letters that starts with an emoji keeps the whole emoji (not half of it).
  assert.match(renderToStaticMarkup(pageIconElement({ name: '🔥🔥', brand: { theme: 'seal', primary: null, accent: null, logoUrl: null, tagline: null } })), />🔥</)
  assert.equal(studioBrand(brandInput({ name: '🔥 !' })).initials, '🔥')
})

test('a design request needs a name, an email and an idea, and names the company', async () => {
  const { designRequestProblem, designRequestTicket, DESIGN_IDEA_MAX } = await import('@/lib/brand-studio/design-request')
  const ok = { name: 'Pat', email: 'pat@example.com', phone: '', idea: 'A new logo' }
  assert.equal(designRequestProblem(ok), null)
  assert.match(designRequestProblem({ ...ok, name: ' ' }), /name/)
  assert.match(designRequestProblem({ ...ok, email: 'pat@' }), /email/)
  assert.match(designRequestProblem({ ...ok, idea: '' }), /in mind/)
  assert.match(designRequestProblem({ ...ok, idea: 'x'.repeat(DESIGN_IDEA_MAX + 1) }), /under/)
  const t = designRequestTicket(ok, { name: 'Gulf Coast Roof Co.', segment: 'commercial', slug: 'gulf-coast-roof-co', listed: false })
  assert.equal(t.kind, 'dealer_support')
  assert.equal(t.subject, 'Custom design request: Gulf Coast Roof Co.')
  assert.match(t.body, /Phone: not given/)
  assert.match(t.body, /Commercial roofing/)
  assert.match(t.body, /not public yet \(\/contractor\/gulf-coast-roof-co\/\)/)
})

test('an accented name gets its letters as initials', async () => {
  const { initialsOf } = await import('@/lib/contractors/theme')
  assert.equal(initialsOf('Ébano & Sons'), 'ES')
  assert.equal(initialsOf('Peña Roofing LLC'), 'PR')
})

test('every piece names Crazy Seal once, in its faint powered-by line, and shows no Crazy Seal logo', () => {
  const ren = { font: 'x', src: (u) => u, logoAspect: 2 }
  for (const input of [brandInput(), brandInput({ listed: false, website: null, logoUrl: null, tagline: null })]) {
    const brand = studioBrand(input)
    for (const d of DESIGNS) {
      const html = renderToStaticMarkup(renderDesign(d, brand, ren))
      assert.equal(html.match(/Crazy Seal/g)?.length ?? 0, 1, `${d.id}: once`)
      assert.ok(html.includes(POWERED_BY), `${d.id}: as ${POWERED_BY}`)
      assert.doesNotMatch(html, /CRAZY-SEAL-LOGO|certified/i, `${d.id}: no Crazy Seal logo or installer badge`)
    }
  }
})

const sharp = (await import('sharp')).default
const { fetchPicture } = await import('@/lib/brand-studio/render')

/** Pure red pixels in a PNG (the standard navy and yellow and the green stub photos have none, so only a red logo makes them). */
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
    const png = await designPng(DESIGNS[0], studioBrand(brandInput({ logoUrl: `https://media.crazyseal.com/site-assets/contractors/c1/logo.${type.split('/')[1]}` })))
    assert.ok((await redPixels(png)) > 10_000, `${type}: the logo's pixels are on the post`)
  }
  // And with no logo at all, none (the initials are in the accent color).
  cdn({ logo: null })
  assert.equal(await redPixels(await designPng(DESIGNS[0], studioBrand(brandInput()))), 0)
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
      assert.ok((await redPixels(await designPng(DESIGNS[0], brand))) > 10_000, `${what}: drawn on a post`)
      assert.ok((await redPixels(await designPng(DESIGNS.find((d) => d.kind === 'wide'), brand))) > 3_000, `${what}: drawn on a wide post`)
    }
    // Cut off part-way: the file is still made, with the initials.
    const cutOff = await sharp({ create: { width: 400, height: 200, channels: 3, background: '#ff0000' } }).png({ compressionLevel: 0 }).toBuffer()
    cdn({ logo: cutOff.subarray(0, Math.floor(cutOff.length / 2)), logoType: 'image/png' })
    const brand = studioBrand(brandInput({ logoUrl: 'https://media.crazyseal.com/site-assets/contractors/c1/logo-2.png' }))
    const post = await designPng(DESIGNS[0], brand)
    assert.deepEqual(pngSize(post), { width: 1080, height: 1080 })
    assert.equal(await redPixels(post), 0, 'no half a logo')
  } finally {
    ;[console.error, console.warn] = quiet
  }
})

test('a logo that can’t be fetched or read gives way to the initials on every kind of piece', async () => {
  const cutOff = await sharp({ create: { width: 400, height: 200, channels: 3, background: '#ff0000' } }).png({ compressionLevel: 0 }).toBuffer()
  const quiet = [console.error, console.warn]
  console.error = () => {}
  console.warn = () => {}
  try {
    for (const [logo, what] of [
      [null, 'a logo address that answers 404'],
      [new TextEncoder().encode('<html>not a picture</html>'), 'an address that isn’t a picture'],
      [cutOff.subarray(0, Math.floor(cutOff.length / 2)), 'a logo cut off part-way'],
    ]) {
      cdn({ logo, logoType: 'image/png' })
      const brand = studioBrand(brandInput({ logoUrl: 'https://media.crazyseal.com/site-assets/contractors/c1/logo-3.png' }))
      for (const kind of ['post', 'wide', 'story', 'flyer']) {
        const d = DESIGNS.find((x) => x.kind === kind)
        const png = await designPng(d, brand)
        assert.deepEqual(pngSize(png), { width: FORMATS[d.format].width, height: FORMATS[d.format].height }, `${what}: ${d.id}`)
        assert.equal(await redPixels(png), 0, `${what}: ${d.id} has no half a logo`)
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

test('under their name the kit says what they do and where; a shared link says the same', () => {
  assert.equal(studioBrand(brandInput()).subline, 'RV roofing  ·  Denver, CO')
  assert.equal(studioBrand(brandInput({ segment: 'commercial', city: null, state: null })).subline, 'Commercial roofing')
  assert.equal(pageBlurb(studioBrand(brandInput())), 'Summit RV Roofing: RV roofing in Denver, CO. Ask us for a quote.')
  assert.equal(pageBlurb(studioBrand(brandInput({ city: null, state: null }))), 'Summit RV Roofing: RV roofing. Ask us for a quote.')
  assert.equal(POWERED_BY, 'Powered by Crazy Seal')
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
  // Each two-line name's size and the widths its box can have: a small box, the wide post, the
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
    for (const d of DESIGNS) assert.deepEqual(pngSize(await designPng(d, brand)), { width: FORMATS[d.format].width, height: FORMATS[d.format].height }, `${name}: ${d.id}`)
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
  const l = bandLayout(brand, ren, row)
  assert.ok(l.nameWidth >= 600, `the name keeps ${l.nameWidth}px beside a 6:1 logo`)
  assert.ok(l.callWidth <= row.width * 0.55 + 1, 'the phone pill stays within 55% of its row')
  assert.ok(l.siteWidth >= row.width * 0.4, 'the web address gets the rest')
  assert.ok(l.pillFont < 32 && l.pillFont > 14, 'a long phone gets smaller type, not a wider pill')
  // A plain phone stays at full size.
  assert.equal(bandLayout(studioBrand(brandInput()), ren, row).pillFont, 32)
})

test('accent text that wouldn’t read on the main color falls back to the main color’s ink', () => {
  assert.ok(contrast('#ffffff', '#000000') > 20)
  assert.equal(accentText(studioBrand(brandInput())), '#f9ea1c', 'the standard yellow on navy reads')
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

test('the studio’s own pictures (the live preview’s photos, the design team’s samples) are there, light and labelled made-up', async () => {
  const fs = await import('node:fs')
  const read = (f) => fs.readFileSync(path.join(root, f), 'utf8')
  const preview = read('src/components/contractor/brand/LivePreview.tsx')
  const design = read('src/components/contractor/brand/DesignRequest.tsx')
  const pictures = [...new Set([...`${preview}\n${design}`.matchAll(/'(\/brand-studio\/(?:preview|custom)\/[\w.-]+)'/g)].map((m) => m[1]))]
  assert.ok(pictures.filter((p) => p.includes('/preview/')).length >= 2, 'a photo for each kind of roofs')
  assert.equal(pictures.filter((p) => p.includes('/custom/')).length, 3, 'three samples')
  for (const p of pictures) {
    const file = path.join(root, 'public', p)
    assert.ok(fs.existsSync(file), `${p} is in public/`)
    const meta = await sharp(file).metadata()
    assert.equal(meta.format, 'jpeg', p)
    assert.ok(meta.width >= 1200 && meta.width <= 1800, `${p} is ${meta.width} wide`)
    assert.ok(fs.statSync(file).size < 250_000, `${p} is light enough for the page`)
  }
  // The samples are made up, and the page says so; none is Crazy Seal's own work or name.
  assert.match(design, /made-up compan/)
  assert.doesNotMatch(design.slice(design.indexOf('DESIGN_EXAMPLES')), /company: '[^']*Crazy Seal/)
})
