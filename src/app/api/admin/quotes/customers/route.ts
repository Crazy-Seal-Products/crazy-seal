import { NextRequest, NextResponse } from 'next/server'
import { getAdminSections, getPortalAdmin } from '@/lib/portal/admin/auth'
import { getRepRoster, repForAdmin } from '@/lib/portal/admin/reps'
import { searchQuoteCustomers } from '@/lib/quotes/customer-search'

export const dynamic = 'force-dynamic'

/**
 * The staff builder's "Who's calling?" search (GET ?q=…): Shopify
 * customers (for roles with Customers), contractors and the past quotes this
 * admin can open. A GET, not a server action, so a search typed quickly
 * isn't queued behind the one before it. Staff with the Quotes section only.
 */
export async function GET(request: NextRequest) {
  const admin = await getPortalAdmin()
  if (!admin) return NextResponse.json({ error: 'Sign in again.' }, { status: 401 })
  const sections = await getAdminSections()
  if (!sections.includes('quotes')) return NextResponse.json({ error: 'Your role can’t open Quotes.' }, { status: 403 })
  const q = request.nextUrl.searchParams.get('q') ?? ''
  const repId = admin.role === 'sales_rep' ? (repForAdmin(admin, await getRepRoster())?.id ?? null) : undefined
  try {
    const hits = await searchQuoteCustomers(q, { customers: sections.includes('customers'), repId })
    return NextResponse.json({ hits }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    console.error('[admin quotes] customer search failed', err)
    return NextResponse.json({ error: 'Search isn’t working right now. Add them as a new customer.' }, { status: 500 })
  }
}
