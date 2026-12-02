import { NextResponse } from 'next/server'
import { ipOverLimit } from '@/lib/security/rate-limit'
import { isPrivatePath, isSecretParam, redactUrl } from './private-paths'

/**
 * What the visitor-tracking routes (/api/tracking/*) do to a request before
 * anything is saved. They are public and write with the service role, so
 * what a browser sends is treated as untrusted:
 *
 * - at most 32 KB a request, and 300 requests in five minutes per IP (counted
 *   in the database). The tracking tables were 161 MB of a 234 MB database
 *   after four months, and nothing stopped a script from filling the rest;
 * - visitor and session ids must be UUIDs, every text field is cut to a sane
 *   length, and free-form objects are capped by key count and size;
 * - URLs lose their secret parameters, and private pages (certificates,
 *   reset links, quotes, the admin) are not recorded at all
 *   (./private-paths).
 */

export const MAX_BODY_BYTES = 32 * 1024

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const uuid = (v: unknown): string | null => (typeof v === 'string' && UUID.test(v) ? v.toLowerCase() : null)

export function str(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null
  const clean = v.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, max)
  return clean || null
}

/** A flat object of short strings: at most `maxKeys` keys, secret parameters left out. */
export function stringMap(v: unknown, maxKeys = 30, maxValue = 300): Record<string, string> {
  const out: Record<string, string> = {}
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out
  for (const [key, value] of Object.entries(v as Record<string, unknown>)) {
    if (Object.keys(out).length >= maxKeys) break
    const k = str(key, 60)
    const val = typeof value === 'number' ? String(value) : str(value, maxValue)
    if (!k || !val || isSecretParam(k)) continue
    out[k] = val
  }
  return out
}

/** Event details as sent, when they are a small object; otherwise a note that they were dropped. */
export function eventData(v: unknown, maxBytes = 4096): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
  try {
    return JSON.stringify(v).length <= maxBytes ? (v as Record<string, unknown>) : { dropped: 'too large' }
  } catch {
    return {}
  }
}

export interface TrackingBody {
  body: Record<string, unknown>
}

/**
 * Reads and gates a tracking request. Returns the body, or the response to
 * send instead (too big, not JSON, too many, or a private page: the last two
 * answer 200-style so the browser's tracker doesn't retry or log an error).
 */
export async function readTracking(request: Request): Promise<TrackingBody | NextResponse> {
  const declared = Number(request.headers.get('content-length') ?? 0)
  if (declared > MAX_BODY_BYTES) return NextResponse.json({ error: 'Too large' }, { status: 413 })
  let raw: string
  try {
    raw = await request.text()
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  }
  if (raw.length > MAX_BODY_BYTES) return NextResponse.json({ error: 'Too large' }, { status: 413 })
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  if (await ipOverLimit(request, 'tracking', { max: 300, windowSeconds: 5 * 60 })) return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  return { body: body as Record<string, unknown> }
}

/** The page a tracking call is about, or null when it must not be recorded. */
export function trackablePath(v: unknown): string | null {
  const path = str(v, 500)
  if (!path || !path.startsWith('/') || isPrivatePath(path)) return null
  return redactUrl(path, 500)
}

export const skipped = (why: string) => NextResponse.json({ success: true, skipped: why })

export { redactUrl }
