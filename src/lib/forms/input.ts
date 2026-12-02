import { MAX_FORM_PHOTOS } from '@/lib/storage/photo-types'
import { isSingleEmailAddress, ownUrl } from '@/lib/email/html'

/**
 * Reading what a public form posted. Bodies are JSON anyone can write by
 * hand, so every field is checked for type and length before it is saved,
 * emailed or sent to the CRM:
 * - a field that should be text but isn't (an array, an object) reads as empty
 *   instead of crashing the route;
 * - an email is one plain address, never a list (it becomes a recipient);
 * - photo links are only ever files on Crazy Seal's own media host.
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

/**
 * The photo links a form sent, keeping only https files on Crazy Seal's own
 * hosts (what /api/upload/presign hands back), without repeats, at most `max`.
 */
export function uploadUrls(value: unknown, max = 30): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const item of value) {
    const url = ownUrl(item)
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
