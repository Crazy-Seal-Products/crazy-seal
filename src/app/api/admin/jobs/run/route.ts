import { NextRequest, NextResponse } from 'next/server'
import { isJobName, JOBS, runJob } from '@/lib/ops/jobs'
import { addAccessDetail, logAccessFirst } from '@/lib/portal/admin/access-log'
import { getPortalAdmin } from '@/lib/portal/admin/auth'
import { TOP_ROLE } from '@/lib/portal/admin/sections'
import { CROSS_ORIGIN, sameOrigin } from '@/lib/security/origin'

/**
 * "Run now" on the admin's Scheduled jobs page: starts one job straight away.
 *
 * Developers only (the top role), checked here on the server whatever the
 * page showed, and only for a POST from the site's own pages. It isn't held
 * to the job's scheduled slots (a person asked for it), and doesn't use one
 * up, but the one-at-a-time rule holds: a job that is running answers
 * "running right now". Who ran what is written to the access log before the
 * job starts; if that can't be written, the job doesn't start (503).
 */
export const maxDuration = 300

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: CROSS_ORIGIN }, { status: 403 })
  const admin = await getPortalAdmin()
  if (!admin) return NextResponse.json({ error: 'Sign in to the admin first.' }, { status: 401 })
  if (admin.role !== TOP_ROLE) return NextResponse.json({ error: 'Only a Developer can run a scheduled job by hand.' }, { status: 403 })

  const body = (await request.json().catch(() => null)) as { job?: unknown } | null
  if (!isJobName(body?.job)) return NextResponse.json({ error: 'Unknown job.' }, { status: 400 })
  const name = body.job

  const logged = await logAccessFirst(admin, 'job_run', name, { started: new Date().toISOString() })
  if (!logged) return NextResponse.json({ ok: false, error: 'The run couldn’t be written to the access log, so it wasn’t started. Try again in a minute.' }, { status: 503 })
  const report = await runJob(name, { trusted: true, trigger: 'manual', by: admin.email })
  await addAccessDetail(logged, { decision: report.decision, ok: report.outcome?.ok ?? null })

  if (report.decision !== 'run') {
    return NextResponse.json({ ok: false, error: `${JOBS[name].title} is running right now. Try again when it has finished.` }, { status: 409 })
  }
  const outcome = report.outcome!
  return NextResponse.json({ ok: outcome.ok, recorded: report.recorded, result: outcome.result }, { status: outcome.ok ? 200 : 500 })
}
