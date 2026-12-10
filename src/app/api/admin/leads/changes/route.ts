import { NextResponse } from 'next/server'
import { requireStaff } from '@/lib/admin/require-staff'
import { leadsMark } from '@/lib/portal/admin/leads'

export const dynamic = 'force-dynamic'

/**
 * Whether the leads have changed, for open Leads pages (LiveRefresh): a short
 * value that changes when a lead is claimed, assigned, moved or added, or its
 * quote changes. Anyone whose role can open Leads. Reads only.
 */
export async function GET() {
  const staff = await requireStaff('leads')
  if (!staff) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return NextResponse.json({ mark: await leadsMark() }, { headers: { 'Cache-Control': 'no-store' } })
}
