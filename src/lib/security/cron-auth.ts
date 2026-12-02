import { createHash, timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'

/**
 * True only for Vercel Cron: `Authorization: Bearer <CRON_SECRET>`, compared in constant
 * time. A missing CRON_SECRET refuses every request.
 */
export function isCronRequest(request: Request): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const given = createHash('sha256').update(request.headers.get('authorization') ?? '').digest()
  const expected = createHash('sha256').update(`Bearer ${secret}`).digest()
  return timingSafeEqual(given, expected)
}

/**
 * The gate every /api/cron/ route starts with: null to carry on, or the
 * response to send instead.
 *
 * Fails closed. The cron routes used to skip the check when CRON_SECRET was
 * unset, so on a deployment without it anyone could run the jobs. Now an
 * unset secret refuses everyone, Vercel Cron included, and says why in the
 * log and the response (503, so it shows up as a failing cron in Vercel
 * rather than as a quiet 401). Set CRON_SECRET in Vercel before deploying
 * this: Vercel then sends it with every cron call on its own.
 */
export function cronGuard(request: Request, job: string): NextResponse | null {
  if (!process.env.CRON_SECRET) {
    console.error(`[cron/${job}] refused: CRON_SECRET is not set, so no cron job can run. Set it in Vercel (Settings → Environment Variables) and redeploy.`)
    return NextResponse.json({ error: 'CRON_SECRET is not configured' }, { status: 503 })
  }
  if (!isCronRequest(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return null
}
