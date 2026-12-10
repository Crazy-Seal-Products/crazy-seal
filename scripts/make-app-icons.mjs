// Makes the home screen app icons in public/app-icons/ from the Crazy Seal logo (the 1000x800
// original on media.crazyseal.com, or a file you name), for the two web app manifests
// (src/lib/home-screen/apps.ts):
//
//   portal-192.png, portal-512.png             the logo on clear, for computers and launchers
//   portal-maskable-192.png, -512.png           the logo inside the round safe zone on white, for Android
//   portal-apple-touch.png                      180x180 on white (an iPhone fills clear pixels with black)
//   admin-*.png                                  the same on the admin's navy, so the two apps look different
//
//   node scripts/make-app-icons.mjs [logo.png]
//
// Uses sharp (installed with Next.js). Run it again whenever the logo changes, and commit the PNGs.
import sharp from 'sharp'
import { mkdirSync } from 'node:fs'
import path from 'node:path'

const LOGO_URL = 'https://media.crazyseal.com/site-assets/wp-media/2019/03/CRAZY-SEAL-LOGO-1000x800.png'
const out = path.resolve(import.meta.dirname, '../public/app-icons')
mkdirSync(out, { recursive: true })

async function loadLogo() {
  const file = process.argv[2]
  if (file) return sharp(file).toBuffer()
  const res = await fetch(LOGO_URL)
  if (!res.ok) throw new Error(`Could not download the logo: HTTP ${res.status}`)
  return Buffer.from(await res.arrayBuffer())
}

// The logo trimmed to its drawing (the original has a clear margin).
const logo = await sharp(await loadLogo()).ensureAlpha().trim({ threshold: 1 }).png().toBuffer()

/**
 * One square icon: the logo `fill` of the width, centred on `bg` (null: clear). A maskable icon's
 * safe zone is the circle 80% across; the logo's corners are clear, so 0.66 of the width keeps the
 * drawing inside it.
 */
async function icon(file, size, fill, bg, rounded = false) {
  const width = Math.round(size * fill)
  const art = await sharp(logo).resize({ width, fit: 'inside' }).png().toBuffer()
  const meta = await sharp(art).metadata()
  const base = bg
    ? rounded
      ? sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${Math.round(size * 0.22)}" fill="${bg}"/></svg>`))
      : sharp({ create: { width: size, height: size, channels: 4, background: bg } })
    : sharp({ create: { width: size, height: size, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
  await base
    .composite([{ input: art, left: Math.round((size - meta.width) / 2), top: Math.round((size - meta.height) / 2) }])
    .png({ compressionLevel: 9 })
    .toFile(path.join(out, file))
  console.log(`${file}  ${size}x${size}`)
}

const WHITE = '#FFFFFF'
const NAVY = '#0B2545'

await icon('portal-192.png', 192, 0.94, null)
await icon('portal-512.png', 512, 0.94, null)
await icon('portal-maskable-192.png', 192, 0.66, WHITE)
await icon('portal-maskable-512.png', 512, 0.66, WHITE)
await icon('portal-apple-touch.png', 180, 0.84, WHITE)

// The admin's: a navy tile, so staff can tell it from the contractor portal at a glance.
await icon('admin-192.png', 192, 0.8, NAVY, true)
await icon('admin-512.png', 512, 0.8, NAVY, true)
await icon('admin-maskable-192.png', 192, 0.66, NAVY)
await icon('admin-maskable-512.png', 512, 0.66, NAVY)
await icon('admin-apple-touch.png', 180, 0.84, NAVY)
