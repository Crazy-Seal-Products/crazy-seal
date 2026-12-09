/**
 * Server side of the marketing kit: turns a design into the PNG (or the
 * flyer's PDF) a contractor downloads, and puts their details into Crazy
 * Seal's brochures. The designs are src/lib/brand-studio/templates.tsx, the
 * same ones the studio previews; next/og (Satori and Resvg) draws them here.
 *
 * Pictures are fetched here first, with a time limit and a size cap, so one
 * slow or missing picture never fails a download: a missing photo leaves its
 * space dark and a missing logo shows the contractor's initials. Only https
 * addresses on a public host are fetched, never redirects.
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ImageResponse } from 'next/og'
import type { ReactElement } from 'react'
import { PDFDocument } from 'pdf-lib'
import type { StudioBrand } from './brand'
import { designImages, type BrochureAsset, type DesignAsset } from './catalog'
import { pictureType } from './picture-type'
import { designSize, renderDesign, renderStamp, type Renderer } from './templates'

export const FONT_NAME = 'Plus Jakarta Sans'

type Font = { name: string; data: ArrayBuffer; weight: 500 | 700 | 800; style: 'normal' }

let fontsLoaded: Promise<Font[]> | null = null

/** Plus Jakarta Sans (the site's display face) at the three weights the designs use. Without them, next/og's own font. */
export function loadFonts(): Promise<Font[]> {
  fontsLoaded ??= (async () => {
    const dir = join(process.cwd(), 'src/lib/brand-studio/fonts')
    const files: [string, Font['weight']][] = [
      ['PlusJakartaSans-Medium.ttf', 500],
      ['PlusJakartaSans-Bold.ttf', 700],
      ['PlusJakartaSans-ExtraBold.ttf', 800],
    ]
    try {
      return await Promise.all(
        files.map(async ([file, weight]) => {
          const buf = await readFile(join(dir, file))
          return { name: FONT_NAME, data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer, weight, style: 'normal' as const }
        }),
      )
    } catch (err) {
      console.error('[brand-studio] fonts missing, drawing with the default font', err)
      fontsLoaded = null
      return []
    }
  })()
  return fontsLoaded
}

/* --------------------------------------------------------------- pictures */

export interface Picture {
  dataUrl: string
  width: number
  height: number
}

const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
/**
 * A server's label a picture may come with: what the bytes are is decided later (pictureType), so a
 * PNG served as image/jpg, as octet-stream or with no type at all still draws. A web page doesn't.
 */
const pictureLabel = (type: string) => type === '' || type.startsWith('image/') || type.endsWith('/octet-stream')
const MAX_PICTURE_BYTES = 6 * 1024 * 1024
const MAX_PDF_BYTES = 20 * 1024 * 1024

/** An https address on a named public host (no IP literals, no localhost, no credentials). */
export function fetchableUrl(raw: string): URL | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return null
  const host = url.hostname.toLowerCase()
  if (!host.includes('.') || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) return null
  // IPv4 and IPv6 literals: a logo address must name a host.
  if (/^\d+(\.\d+){3}$/.test(host) || host.startsWith('[')) return null
  return url
}

async function fetchBytes(raw: string, max: number, timeoutMs: number, accept: string, allowed: (type: string) => boolean): Promise<{ bytes: Uint8Array; type: string } | null> {
  const url = fetchableUrl(raw)
  if (!url) return null
  try {
    const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs), headers: { accept } })
    if (!res.ok) return null
    const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
    if (!allowed(type)) return null
    const length = Number(res.headers.get('content-length') ?? 0)
    if (length > max || !res.body) return null
    // Read up to the cap and no further, whatever the server says the length is.
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > max) {
        await reader.cancel().catch(() => {})
        return null
      }
      chunks.push(value)
    }
    const bytes = new Uint8Array(total)
    let at = 0
    for (const c of chunks) {
      bytes.set(c, at)
      at += c.byteLength
    }
    return { bytes, type }
  } catch {
    return null
  }
}

/** The largest side a picture is drawn from (Crazy Seal's photos are at most 1920). */
const MAX_SIDE = 2400

/**
 * A picture next/og can draw, by what its bytes are (pictureType), not the type it was served
 * with: an upload is labeled by its file name, and a PNG drawn as a JPEG (or the reverse) breaks
 * the file or leaves it blank. Satori draws PNG and JPEG; it takes WebP and GIF but leaves them
 * blank, so those become a PNG, and so does a picture larger than `maxSide`, scaled down (a huge
 * logo would otherwise use up the server's memory on every download). `reencode` makes a PNG of
 * it whatever it is: a contractor's logo always goes this way, which also refuses a file that's
 * cut off part-way (their initials stand in). Null when it can't be read.
 */
export async function drawablePicture(
  bytes: Uint8Array,
  { maxSide = MAX_SIDE, reencode = false }: { maxSide?: number; reencode?: boolean } = {},
): Promise<{ bytes: Uint8Array; type: string } | null> {
  const type = pictureType(bytes)
  if (!type) {
    console.error('[brand-studio] not a PNG, JPEG, WebP or GIF picture')
    return null
  }
  const size = pictureSize(bytes)
  const small = size !== null && size.width <= maxSide && size.height <= maxSide
  if (!reencode && (type === 'image/png' || type === 'image/jpeg') && small) return { bytes, type }
  try {
    const { default: sharp } = await import('sharp')
    const png = await sharp(bytes, { animated: false, limitInputPixels: 40_000_000 })
      // Turned the way its camera says (a phone photo used as a logo), as a browser shows it.
      .autoOrient()
      .resize({ width: Math.min(1600, maxSide), height: Math.min(1600, maxSide), fit: 'inside', withoutEnlargement: true })
      .png()
      .toBuffer()
    return { bytes: new Uint8Array(png), type: 'image/png' }
  } catch (err) {
    console.error(`[brand-studio] couldn't make a ${type} picture drawable`, err)
    return null
  }
}

/** Width and height from a PNG, JPEG, GIF or WebP file's header; null when it can't tell. */
export function pictureSize(b: Uint8Array): { width: number; height: number } | null {
  const u16be = (i: number) => (b[i] << 8) | b[i + 1]
  const u16le = (i: number) => b[i] | (b[i + 1] << 8)
  const u24le = (i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16)
  const u32be = (i: number) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3]
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { width: u32be(16), height: u32be(20) }
  if (b.length >= 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return { width: u16le(6), height: u16le(8) }
  if (b.length >= 30 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
    const chunk = String.fromCharCode(b[12], b[13], b[14], b[15])
    if (chunk === 'VP8 ') return { width: u16le(26) & 0x3fff, height: u16le(28) & 0x3fff }
    if (chunk === 'VP8L') {
      const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
    }
    if (chunk === 'VP8X') return { width: u24le(24) + 1, height: u24le(27) + 1 }
    return null
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) {
        i++
        continue
      }
      const marker = b[i + 1]
      // Start-of-frame markers carry the size (not DHT 0xC4, JPG 0xC8 or DAC 0xCC).
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: u16be(i + 7), height: u16be(i + 5) }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2
        continue
      }
      i += 2 + u16be(i + 2)
    }
  }
  return null
}

// Crazy Seal's photos never change at an address, and a logo's address changes with each upload,
// so pictures are kept by address for the life of the server instance (a few dozen at most). One
// that couldn't be fetched is remembered for a minute, so a dead logo address isn't asked for again
// on every download.
const pictures = new Map<string, { value: Promise<Picture | null>; failedAt: number | null }>()
const MAX_KEPT = 48
const RETRY_AFTER_MS = 60_000

/** The largest side a contractor's logo is kept at (it's drawn at most about 700 pixels wide). */
export const LOGO_SIDE = 800

/**
 * A picture as a data URL with its size, or null when it can't be fetched (logged). `maxSide`
 * scales it down first: a logo is kept at LOGO_SIDE, so the cache holds small files. A `logo` is
 * always made into a fresh PNG (see drawablePicture).
 */
export function fetchPicture(url: string, maxSide = MAX_SIDE, logo = false): Promise<Picture | null> {
  const key = `${maxSide}${logo ? ' logo' : ''} ${url}`
  const kept = pictures.get(key)
  if (kept && (kept.failedAt === null || Date.now() - kept.failedAt < RETRY_AFTER_MS)) return kept.value
  const entry: { value: Promise<Picture | null>; failedAt: number | null } = { value: Promise.resolve(null), failedAt: null }
  entry.value = (async () => {
    const got = await fetchBytes(url, MAX_PICTURE_BYTES, 8000, PICTURE_TYPES.join(','), pictureLabel)
    const drawable = got ? await drawablePicture(got.bytes, { maxSide, reencode: logo }) : null
    const size = drawable ? pictureSize(drawable.bytes) : null
    if (!drawable || !size) {
      console.warn(`[brand-studio] picture unavailable: ${url}`)
      entry.failedAt = Date.now()
      return null
    }
    return { dataUrl: `data:${drawable.type};base64,${Buffer.from(drawable.bytes).toString('base64')}`, ...size }
  })()
  pictures.delete(key)
  pictures.set(key, entry)
  if (pictures.size > MAX_KEPT) pictures.delete(pictures.keys().next().value as string)
  return entry.value
}

/** Crazy Seal's own photos couldn't be fetched: the file would have dark holes, so it isn't made. */
export class PicturesUnavailable extends Error {}

/**
 * What a design draws pictures from. Crazy Seal's photos (`urls`) must all load or the file isn't
 * made (PicturesUnavailable); the contractor's logo may fail, and then their initials stand in.
 */
async function rendererFor(urls: string[], brand: StudioBrand): Promise<Renderer> {
  const wanted = [...new Set([...urls, ...(brand.logoUrl ? [brand.logoUrl] : [])])]
  const got = await Promise.all(wanted.map((u) => (u === brand.logoUrl && !urls.includes(u) ? fetchPicture(u, LOGO_SIDE, true) : fetchPicture(u))))
  const map = new Map(wanted.map((u, i) => [u, got[i]]))
  const missing = urls.filter((u) => !map.get(u))
  if (missing.length) throw new PicturesUnavailable(`Crazy Seal pictures unavailable: ${missing.join(', ')}`)
  const logo = brand.logoUrl ? map.get(brand.logoUrl) : null
  return {
    font: FONT_NAME,
    src: (u) => map.get(u)?.dataUrl ?? null,
    logoAspect: logo && logo.height ? logo.width / logo.height : null,
  }
}

/* ------------------------------------------------------------------ files */

async function png(element: ReactElement, width: number, height: number): Promise<Uint8Array> {
  const fonts = await loadFonts()
  // An empty list would replace next/og's own font rather than fall back to it.
  const res = new ImageResponse(element, { width, height, ...(fonts.length ? { fonts } : {}) })
  return new Uint8Array(await res.arrayBuffer())
}

/**
 * Draws with the contractor's logo, and if the drawing fails with it (a logo file the renderer
 * can't read after all), draws again with their initials, so the download still comes. Logged.
 */
async function withLogoOrInitials<T>(brand: StudioBrand, draw: (brand: StudioBrand) => Promise<T>): Promise<T> {
  try {
    return await draw(brand)
  } catch (err) {
    if (!brand.logoUrl || err instanceof PicturesUnavailable) throw err
    console.error(`[brand-studio] drawing failed with the logo ${brand.logoUrl}; drawing with the initials instead`, err)
    return draw({ ...brand, logoUrl: null })
  }
}

/** A design as a PNG, `k` times its format's size. */
export async function designPng(asset: DesignAsset, brand: StudioBrand, k = 1): Promise<Uint8Array> {
  const { width, height } = designSize(asset, k)
  return withLogoOrInitials(brand, async (b) => png(renderDesign(asset, b, await rendererFor(designImages(asset), b), k), width, height))
}

function describe(doc: PDFDocument, title: string, brand: StudioBrand) {
  doc.setTitle(`${title} - ${brand.name}`)
  doc.setAuthor(brand.name)
  doc.setCreator('Crazy Seal brand studio')
  doc.setProducer('Crazy Seal')
}

/** The flyer as a one-page letter PDF (drawn at 1.5× its size, 225 dots an inch: sharp on paper, and a few at once fit the server's memory). */
export async function flyerPdf(asset: DesignAsset, brand: StudioBrand): Promise<Uint8Array> {
  const image = await designPng(asset, brand, 1.5)
  // Into the PDF as a JPEG: pdf-lib decodes a PNG of this size in memory (hundreds of megabytes);
  // a JPEG goes in as it is, and at this quality the type stays crisp on paper.
  const { default: sharp } = await import('sharp')
  const jpeg = await sharp(image).flatten({ background: '#ffffff' }).jpeg({ quality: 90, chromaSubsampling: '4:4:4' }).toBuffer()
  const doc = await PDFDocument.create()
  describe(doc, asset.title, brand)
  const page = doc.addPage([612, 792])
  page.drawImage(await doc.embedJpg(jpeg), { x: 0, y: 0, width: 612, height: 792 })
  return doc.save()
}

const pdfs = new Map<string, Promise<Uint8Array | null>>()

async function brochureSource(url: string): Promise<Uint8Array | null> {
  const kept = pdfs.get(url)
  if (kept) return kept
  const loading = fetchBytes(url, MAX_PDF_BYTES, 20000, 'application/pdf', () => true).then((got) => {
    if (!got || String.fromCharCode(...got.bytes.slice(0, 5)) !== '%PDF-') {
      pdfs.delete(url)
      return null
    }
    return got.bytes
  })
  pdfs.set(url, loading)
  return loading
}

/** For tests: forget the pictures and brochures this instance has fetched. */
export function forgetFetched() {
  pictures.clear()
  pdfs.clear()
}

/** The stamp alone, as a PNG (8 pixels to the point), for the preview tests and the PDF. */
export async function stampPng(brochure: BrochureAsset, brand: StudioBrand, k = 8): Promise<Uint8Array> {
  // No Crazy Seal photos in the box, only the logo, which rendererFor fetches as a logo: initials if it fails.
  return withLogoOrInitials(brand, async (b) => png(renderStamp(brochure, b, await rendererFor([], b), k), Math.round(brochure.stamp.w * k), Math.round(brochure.stamp.h * k)))
}

export class BrochureUnavailable extends Error {}

/** Crazy Seal's brochure with the contractor's details over its "contact your dealer" box. */
export async function brochurePdf(brochure: BrochureAsset, brand: StudioBrand): Promise<Uint8Array> {
  const source = await brochureSource(brochure.pdf)
  if (!source) throw new BrochureUnavailable(`brochure unavailable: ${brochure.pdf}`)
  const doc = await PDFDocument.load(source)
  const page = doc.getPage(brochure.stamp.page)
  const box = page.getMediaBox()
  // The box was measured on this layout: a brochure that's been redone must be measured again, not stamped blind.
  if (Math.abs(box.width - brochure.page.width) > 1 || Math.abs(box.height - brochure.page.height) > 1 || page.getRotation().angle % 360 !== 0) {
    throw new BrochureUnavailable(`brochure layout changed: ${brochure.pdf}`)
  }
  const { x, y, w, h } = brochure.stamp
  const stamp = await doc.embedPng(await stampPng(brochure, brand))
  page.drawImage(stamp, { x: box.x + x, y: box.y + y, width: w, height: h })
  describe(doc, brochure.title, brand)
  return doc.save()
}
