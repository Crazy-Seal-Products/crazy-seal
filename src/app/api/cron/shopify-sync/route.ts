import { NextRequest, NextResponse } from 'next/server'
import { refreshFromShopify } from '@/lib/portal/admin/refresh'
import { cronGuard } from '@/lib/security/cron-auth'

/**
 * Every four hours, from Vercel Cron (vercel.json): pulls the orders and
 * customers Shopify changed since the last run into the local copy
 * (refreshFromShopify in lib/portal/admin/refresh).
 *
 * The copy used to catch up only when someone opened the admin, and the
 * webhooks that should keep it current were not arriving. The copy feeds
 * contractor order counts (the 26+/51+ discount tiers), the portal's Orders
 * page, and the trigger that marks a quote ordered, so it can't depend on
 * staff happening to be signed in. Webhooks still make it instant when they
 * work; this bounds how stale it can get when they don't.
 *
 * One run reads up to 12 pages of orders and 10 of customers and reports
 * hasMore when there is more to fetch; the next run continues from there.
 *
 * Scheduled as six once-a-day entries (a Vercel Hobby project rejects a cron
 * that runs more than once a day; on Pro, one every-fifteen-minutes line can
 * replace them). Opening the admin or the contractor portal also tops the copy up
 * when it hasn't been refreshed in the last ten minutes.
 */
export const maxDuration = 300

export async function GET(request: NextRequest) {
  const denied = cronGuard(request, 'shopify-sync')
  if (denied) return denied
  const result = await refreshFromShopify()
  if (result.error) {
    console.error('[cron/shopify-sync]', result.error)
    return NextResponse.json({ ok: false, error: 'Shopify refresh failed', at: result.at }, { status: 502 })
  }
  return NextResponse.json({ ok: true, orders: result.orders, customers: result.customers, hasMore: result.hasMore, at: result.at })
}
