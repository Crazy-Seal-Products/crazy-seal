import { NextResponse } from 'next/server'
import { isAlive } from '@/lib/ops/health'

/**
 * Public liveness check for an uptime monitor: 200 {"ok":true} when the site
 * is up and can reach its database, 503 otherwise. Says nothing else. The
 * detailed check, behind CE_OPS_SECRET, is /api/ops/health/.
 */
export const dynamic = 'force-dynamic'

export async function GET() {
  const ok = await isAlive()
  return NextResponse.json({ ok }, { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } })
}
