import { NextResponse } from 'next/server'
import { authorizeOps } from '@/lib/ops/auth'
import { runHealthChecks } from '@/lib/ops/health'

/**
 * The detailed health check, for the Company Engineers Command Center and
 * any monitor that holds CE_OPS_SECRET: each dependency and backlog with a
 * level and a plain-words detail (runHealthChecks in lib/ops/health).
 * 200 when the site can do its whole job (status "ok" or "degraded"), 503
 * when part of it is down. Add ?deep=1 to also sign in to Gmail, Zoho and
 * Shopify; poll that every few minutes at most.
 *
 * The public, detail-free check is /api/health/.
 */
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(request: Request) {
  const denied = authorizeOps(request)
  if (denied) return denied
  try {
    const deep = ['1', 'true'].includes(new URL(request.url).searchParams.get('deep') ?? '')
    const report = await runHealthChecks({ deep })
    return NextResponse.json(report, { status: report.ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    console.error('[ops/health]', err)
    return NextResponse.json({ ok: false, status: 'down', checks: [{ name: 'health check', level: 'fail', detail: 'The health check itself failed.' }] }, { status: 500 })
  }
}
