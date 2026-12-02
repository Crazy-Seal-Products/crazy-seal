import { NextRequest, NextResponse } from 'next/server'
import { runMaintenance } from '@/lib/ops/maintenance'
import { cronGuard } from '@/lib/security/cron-auth'

/**
 * Daily, from Vercel Cron (vercel.json): housekeeping (runMaintenance in
 * lib/ops/maintenance): old rate-limit windows, delivered outbox rows, and
 * expired sessions and sign-in links.
 */
export const maxDuration = 120

export async function GET(request: NextRequest) {
  const denied = cronGuard(request, 'maintenance')
  if (denied) return denied
  const report = await runMaintenance()
  // "skipped: …" (a migration not applied yet) is not a failure; "failed: …" is.
  const failed = Object.values(report).some((v) => typeof v === 'string' && v.startsWith('failed'))
  return NextResponse.json({ ok: !failed, removed: report }, { status: failed ? 500 : 200 })
}
