import { NextRequest, NextResponse } from 'next/server'
import { runQuoteFollowups } from '@/lib/quotes/followups'
import { cronGuard } from '@/lib/security/cron-auth'

/**
 * Daily, from Vercel Cron (vercel.json): reminders, and with auto_reoffer on
 * the follow-up offer, for public builder quotes nobody has checked out
 * (runQuoteFollowups in lib/quotes/followups).
 *
 * Only Vercel Cron can call it (CRON_SECRET, see cronGuard). The job is also
 * safe to call twice: each quote gets at most one reminder and one offer,
 * each claimed before it's sent and only once its time has come.
 */
export const maxDuration = 300

export async function GET(request: NextRequest) {
  const denied = cronGuard(request, 'quote-followups')
  if (denied) return denied
  try {
    const run = await runQuoteFollowups()
    return NextResponse.json({ ok: true, ...run })
  } catch (err) {
    console.error('[cron/quote-followups]', err)
    return NextResponse.json({ error: 'Failed' }, { status: 500 })
  }
}
