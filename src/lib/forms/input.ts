import { MAX_FORM_PHOTOS } from '@/lib/storage/photo-types'
import { isSingleEmailAddress, ownUrl } from '@/lib/email/html'

/**
 * Reading what a public form posted. Bodies are JSON anyone can write by
 * hand, so every field is checked for type and length before it is saved,
 * emailed or sent to the CRM:
 * - a field that should be text but isn't (an array, an object) reads as empty
 *   instead of crashing the route;
 * - an email is one plain address, never a list (it becomes a recipient);
 * - photo links are only ever uploads on Crazy Seal's media host, in the
 *   folders the upload links are signed for.
 */

/** The value as trimmed text, cut to `max` characters. Anything that isn't a string or number is ''. */
export function text(value: unknown, max: number): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value).slice(0, max)
  if (typeof value !== 'string') return ''
  // Control characters (other than tab and line breaks) have no place in a form field.
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max)
}

/** text(), or null when empty: for optional database columns. */
export function optionalText(value: unknown, max: number): string | null {
  return text(value, max) || null
}

/** One lowercased email address, or null when the value isn't exactly that. */
export function emailAddress(value: unknown): string | null {
  const address = text(value, 254).toLowerCase()
  return isSingleEmailAddress(address) ? address : null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function uuidOrNull(value: unknown): string | null {
  return typeof value === 'string' && UUID.test(value) ? value.toLowerCase() : null
}

/** Where uploads are served from: the media host (uploadedUrl in src/lib/storage/uploads.ts). */
function mediaBases(): string[] {
  const bases = new Set(['https://media.crazyseal.com'])
  const configured = process.env.NEXT_PUBLIC_CLOUDFRONT_URL || (process.env.CLOUDFRONT_DOMAIN ? `https://${process.env.CLOUDFRONT_DOMAIN}` : '')
  if (configured) bases.add(configured.replace(/\/$/, ''))
  return [...bases]
}

/** The folders /api/upload/presign signs links for. */
const UPLOAD_FOLDER = /^\/user-uploads\/(?:lead-photos|warranty|warranty-edited|content-requests)\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,254}$/
/** A contractor's project media (src/lib/contractor/media.ts): user-uploads/projects/<contractor>/<project>/<file>. */
const PROJECT_MEDIA = /^\/user-uploads\/projects\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,254}$/

/**
 * One uploaded file's link, or null: https (or local http in development) on
 * the media host, no query or fragment, and a path the site's uploads use:
 * one of the presign folders, or, when `contractorId` is given (a portal
 * form), that contractor's own project media. A page on crazyseal.com, any
 * other file on the media host, or another contractor's project files are
 * refused.
 */
export function uploadUrl(value: unknown, opts: { contractorId?: string | null } = {}): string | null {
  const url = ownUrl(value)
  if (!url) return null
  const parsed = new URL(url)
  if (parsed.search || parsed.hash) return null
  const base = mediaBases().find((b) => url.startsWith(`${b}/`))
  if (!base) return null
  const path = url.slice(base.length)
  if (UPLOAD_FOLDER.test(path)) return url
  const project = PROJECT_MEDIA.exec(path)
  return project && opts.contractorId && project[1] === opts.contractorId.toLowerCase() ? url : null
}

/** The photo links a form sent, keeping only uploads (uploadUrl), without repeats, at most `max`. */
export function uploadUrls(value: unknown, max = 30, opts: { contractorId?: string | null } = {}): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const item of value) {
    const url = uploadUrl(item, opts)
    if (url && !out.includes(url)) out.push(url)
    if (out.length >= max) break
  }
  return out
}

/** True when a form sent more photos than it can (MAX_FORM_PHOTOS): the route refuses it rather than keep some. */
export function tooManyPhotos(...lists: unknown[]): boolean {
  return lists.some((list) => Array.isArray(list) && list.length > MAX_FORM_PHOTOS)
}

/** A JSON body as a plain object, or null when it is missing, malformed or not an object. */
export async function jsonBody(request: Request): Promise<Record<string, unknown> | null> {
  const body = await request.json().catch(() => null)
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null
}

/** Bots fill the hidden "website" field; people never see it. */
export function honeypotFilled(body: Record<string, unknown>): boolean {
  return typeof body.website === 'string' ? body.website.trim() !== '' : Boolean(body.website)
}
