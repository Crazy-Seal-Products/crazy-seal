import { createAdminClient } from '@/lib/supabase/admin'
import { priceQuoteAsNow } from '@/lib/quotes/create'
import type { QuoteRow } from '@/lib/quotes/types'
import { discountsUnlocked } from './data'

/**
 * Whether a contractor's quote, as priced now (its current revision), was
 * priced without a discount that needed Qualified (the `locked` list its
 * pricing event recorded, src/lib/quotes/create.ts: 'created' for revision 1,
 * 'priced' with its revision after that) and the contractor is Qualified now
 * (or keeps their discounts now).
 * Its held price then misses a discount they get today, so the portal lets
 * them refresh it before the hold ends (refreshPortalQuote). Server only.
 */
export async function lockedSincePriced(quote: { id: string; contractor_id: string | null; revision: number }): Promise<boolean> {
  if (!quote.contractor_id) return false
  const { data, error } = await createAdminClient()
    .from('quote_events')
    .select('kind, data')
    .eq('quote_id', quote.id)
    .in('kind', ['created', 'priced'])
    .returns<{ kind: string; data: { locked?: unknown; revision?: unknown } | null }[]>()
  if (error || !data) return false
  const current = data.find((e) => (e.kind === 'created' ? quote.revision === 1 : Number(e.data?.revision) === quote.revision))
  const locked = current?.data?.locked
  if (!Array.isArray(locked) || !locked.length) return false
  return discountsUnlocked(quote.contractor_id)
}

/**
 * The price an early refresh would give a quote that lockedSincePriced, when
 * it's lower than the held price; null when it isn't (prices went up since)
 * or can't be worked out. The quote page offers the early Refresh my price
 * only then, so the button never offers a refresh the server refuses
 * (refreshPortalQuote checks the same). Read only. Server only.
 */
export async function earlyRefreshTotal(quote: QuoteRow): Promise<number | null> {
  try {
    const preview = await priceQuoteAsNow(quote)
    return preview.total < quote.total ? preview.total : null
  } catch (err) {
    console.error('[onboarding] early refresh preview', err instanceof Error ? err.message : err)
    return null
  }
}
