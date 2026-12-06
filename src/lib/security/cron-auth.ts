import { createHash, timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { runJob, type JobName } from '@/lib/ops/jobs'

/**
 * The gate every /api/cron/ route goes through.
 *
 * Vercel Cron starts a job with a plain GET. Two modes, decided by whether
 * CRON_SECRET is set on the deployment:
 *
 *   Secret set    Only a call carrying `Authorization: Bearer <CRON_SECRET>`
 *                 runs the job (Vercel sends it by itself). Anything else
 *                 gets 401. This is the mode to be in.
 *
 *   Secret unset  "Open mode". The route can't tell Vercel's call from anyone
 *                 else's, so it doesn't try: every call is accepted, but the
 *                 job runs only in one of its scheduled slots (the hour of
 *                 its scheduled time, and up to 75 minutes after it), once
 *                 per slot, kept in
 *                 the database (046). Any other call answers "not due yet"
 *                 and does nothing. Nobody can make a job run early or more
 *                 often than its schedule, which is all an open route could
 *                 be abused for. The answer says only whether the job ran,
 *                 never what it found. Until 046 is applied there is no
 *                 shared record: a call in a slot runs the job as on main
 *                 (one at a time per server instance).
 *
 * The routes used to skip the check entirely when the secret was unset (run
 * on every call), and for a while refused to run at all. Refusing would have
 * stopped every job on a deployment where the secret can't be set yet, so
 * open mode replaces both. One run of a job at a time holds in both modes.
 */

export type CronMode = 'secret' | 'open'

export function cronMode(): CronMode {
  return process.env.CRON_SECRET?.trim() ? 'secret' : 'open'
}

/** True for a call carrying CRON_SECRET, compared in constant time. Always false while it is unset. */
export function isCronRequest(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim()
  if (!secret) return false
  const given = createHash('sha256').update(request.headers.get('authorization') ?? '').digest()
  const expected = createHash('sha256').update(`Bearer ${secret}`).digest()
  return timingSafeEqual(given, expected)
}

let saidOpen = false

/** Handles one call to a job's cron route, in whichever mode the deployment is in. */
export async function scheduledRun(request: Request, name: JobName): Promise<NextResponse> {
  const mode = cronMode()
  if (mode === 'secret' && !isCronRequest(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (mode === 'open' && !saidOpen) {
    saidOpen = true
    console.warn('[cron] CRON_SECRET is not set: scheduled jobs are running in open mode (each only in its scheduled slots). Set it in Vercel to require it.')
  }

  const report = await runJob(name, { trusted: mode === 'secret', trigger: 'schedule' })

  if (report.decision === 'unavailable') return NextResponse.json({ ok: false, error: 'Not available right now' }, { status: 503 })
  if (report.decision !== 'run') {
    // Harmless by design: nothing ran, and the answer is the same for anyone who asks.
    return NextResponse.json({ ok: true, ran: false, skipped: report.decision === 'busy' ? 'already running' : 'not due yet' })
  }

  const outcome = report.outcome!
  const status = outcome.ok ? 200 : 500
  // An open route says whether the job ran and worked, and nothing about what it found.
  if (mode === 'open') return NextResponse.json({ ok: outcome.ok, ran: true }, { status })
  return NextResponse.json({ ok: outcome.ok, ran: true, ...outcome.result }, { status })
}
