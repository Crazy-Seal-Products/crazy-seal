import { createHash, timingSafeEqual } from 'node:crypto'

/**
 * True only for Vercel Cron: `Authorization: Bearer <CRON_SECRET>`, compared in constant
 * time. With no CRON_SECRET set this is always false; the cron routes then skip the check on
 * purpose (each claims its work before sending, so calling them more often does nothing extra),
 * and require it only when CRON_SECRET is set.
 */
export function isCronRequest(request: Request): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const given = createHash('sha256').update(request.headers.get('authorization') ?? '').digest()
  const expected = createHash('sha256').update(`Bearer ${secret}`).digest()
  return timingSafeEqual(given, expected)
}
