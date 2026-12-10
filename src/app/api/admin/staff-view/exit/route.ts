import { NextRequest, NextResponse } from 'next/server'
import { endStaffViewNow } from '@/lib/portal/admin/staff-view'
import { CROSS_ORIGIN, sameOrigin } from '@/lib/security/origin'

/**
 * "Back to my view" (and "Clear it"): ends a Developer's View as of a staff
 * member. A plain form post, so it works without JavaScript, and src/proxy.ts
 * lets it through while the view refuses every other change.
 */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: CROSS_ORIGIN }, { status: 403 })
  return NextResponse.redirect(new URL(await endStaffViewNow(), request.url), 303)
}
