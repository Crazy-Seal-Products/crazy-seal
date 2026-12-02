import { NextRequest, NextResponse } from 'next/server'
import { resendUnsentQuotes } from '@/lib/contractors/quote'
import { cronGuard } from '@/lib/security/cron-auth'

/**
 * Daily, from Vercel Cron (vercel.json): sends again each contractor quote request from the last
 * two weeks that neither the contractor nor Crazy Seal's lead inbox received
 * (resendUnsentQuotes in lib/contractors/quote).
 *
 * Only Vercel Cron can call it (CRON_SECRET, see cronGuard). The job is also safe to call twice:
 * it only touches requests nobody was told about and tries each at most once an hour.
 */
export const maxDuration = 120

export async function GET(request: NextRequest) {
  const denied = cronGuard(request, 'contractor-quotes')
  if (denied) return denied
  try {
    const tried = await resendUnsentQuotes()
    return NextResponse.json({ ok: true, tried })
  } catch (err) {
    console.error('[cron/contractor-quotes]', err)
    return NextResponse.json({ error: 'Failed' }, { status: 500 })
  }
}
