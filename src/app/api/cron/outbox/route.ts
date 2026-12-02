import { NextRequest, NextResponse } from 'next/server'
import { deliverDue, type DeliveryRun } from '@/lib/outbox'
import { cronGuard } from '@/lib/security/cron-auth'

/**
 * Every three hours, from Vercel Cron (vercel.json): delivers the outbox rows
 * that are due (src/lib/outbox). These are lead, quote and warranty emails,
 * Zoho CRM pushes and Meta conversion events that failed their first try
 * after the form was sent, or never got one because the server stopped.
 *
 * Works through the queue in batches until nothing is due or about four
 * minutes have passed; the next run picks up the rest. Safe to call twice at
 * once: a row is delivered only by the run that claims it.
 *
 * The schedule is eight once-a-day entries rather than one "every N minutes"
 * line, because a Vercel Hobby project rejects any cron that runs more than
 * once a day and the plan isn't recorded in this repo. On a Pro plan they can
 * be replaced with a single every-ten-minutes line. Retries don't wait for this job
 * alone: every form submission and every admin page view also delivers a few
 * rows that are due (flush in src/lib/outbox, the admin layout).
 */
export const maxDuration = 300

export async function GET(request: NextRequest) {
  const denied = cronGuard(request, 'outbox')
  if (denied) return denied
  const started = Date.now()
  const total: DeliveryRun = { sent: 0, retrying: 0, dead: 0 }
  try {
    while (Date.now() - started < 240_000) {
      const run = await deliverDue({ limit: 20 })
      total.sent += run.sent
      total.retrying += run.retrying
      total.dead += run.dead
      if (run.sent + run.retrying + run.dead === 0) break
    }
    if (total.dead) console.error(`[cron/outbox] ${total.dead} delivery(ies) gave up for good; see the admin's Deliveries page`)
    return NextResponse.json({ ok: true, ...total })
  } catch (err) {
    console.error('[cron/outbox]', err)
    return NextResponse.json({ error: 'Failed', ...total }, { status: 500 })
  }
}
