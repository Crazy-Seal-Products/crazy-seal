import { quoteStatusPill } from '@/components/quotes/portal-quote-rows'
import type { ProUser } from '@/lib/pro/auth'
import { listContractorQuotes } from '@/lib/quotes/data'
import { isExpired } from '@/lib/quotes/types'
import { warrantiesAwaiting } from './dashboard'
import { loadPortalOrders } from './orders'
import { can } from './roles'
import type { ContractorViewer } from './viewer'

/**
 * The few numbers the simple portal's Home shows on its big buttons, each only
 * when the person can open that page (null otherwise): their open quotes and
 * the newest few, orders still on their way, and warranties waiting for
 * Crazy Seal's review. A number that can't be loaded is left off; the button
 * still works.
 */

/** How many of the newest quotes Home lists, to pick up where you left off. */
const RECENT_QUOTES = 4

export interface SimpleQuote {
  id: string
  number: string
  name: string
  total: number
  pill: string
  label: string
}

export interface SimpleHomeData {
  quotes: { open: number; recent: SimpleQuote[] } | null
  orders: { total: number; onTheWay: number } | null
  warranties: { waiting: number } | null
}

async function quotes(viewer: ContractorViewer): Promise<SimpleHomeData['quotes']> {
  // Only their own unless they see everyone's work: the same rule as My quotes.
  const mine = !can(viewer, 'sales.view_all')
  const rows = await listContractorQuotes(viewer.contractor.id, { createdBy: mine ? viewer.proUserId : null, limit: 200 })
  const now = Date.now()
  const open = rows.filter((q) => (q.status === 'open' || q.status === 'checkout') && !isExpired(q, now)).length
  const recent = rows.slice(0, RECENT_QUOTES).map((q) => ({ id: q.id, number: q.number, name: q.name, total: Number(q.total) || 0, ...quoteStatusPill(q, now) }))
  return { open, recent }
}

export async function loadSimpleHome(user: ProUser, viewer: ContractorViewer | null): Promise<SimpleHomeData> {
  const seesQuotes = Boolean(viewer && can(viewer, 'quotes.view'))
  const seesOrders = !viewer || can(viewer, 'orders.view')
  const seesWarranties = Boolean(viewer && can(viewer, 'warranties.view'))
  const quiet = <T>(label: string) => (err: unknown): T | null => {
    console.error(`[portal home] ${label}`, err)
    return null
  }
  const [q, o, w] = await Promise.all([
    seesQuotes && viewer ? quotes(viewer).catch(quiet<SimpleHomeData['quotes']>('quotes')) : Promise.resolve(null),
    seesOrders ? loadPortalOrders(user, viewer?.contractor ?? null).catch(quiet<Awaited<ReturnType<typeof loadPortalOrders>>>('orders')) : Promise.resolve(null),
    seesWarranties && viewer ? warrantiesAwaiting(viewer.contractor.id).catch(quiet<number>('warranties')) : Promise.resolve(null),
  ])
  const live = o ? o.orders.filter((x) => !x.cancelled) : null
  return {
    quotes: q,
    orders: live ? { total: live.length, onTheWay: live.filter((x) => x.fulfillmentStatus !== 'FULFILLED').length } : null,
    warranties: w === null ? null : { waiting: w },
  }
}
