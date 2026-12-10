import { createAdminClient } from '@/lib/supabase/admin'
import { priceQuoteAsNow } from '@/lib/quotes/create'
import type { QuoteRow } from '@/lib/quotes/types'
import { getPricingSettings } from '@/lib/pricing/settings'
import { discountsUnlocked } from './data'

type PricingEvent = { kind: string; data: unknown }

/**
 * Whether a contractor's quote, as priced now (its current revision), was
 * priced without a discount that needed Qualified (the `locked` list its
 * pricing event recorded, src/lib/quotes/create.ts: 'created' for revision 1,
 * 'priced' with its revision after that) and it applies now: the contractor
 * is Qualified or keeps their discounts, or Pricing no longer has it ticked.
 * Its held price then misses a discount they get today, so the portal lets
 * them refresh it before the hold ends (refreshPortalQuote). Server only.
 * `loaded`: the quote's events a page already read, to skip a second read.
 */
export async function lockedSincePriced(quote: { id: string; contractor_id: string | null; revision: number }, loaded?: readonly PricingEvent[]): Promise<boolean> {
  if (!quote.contractor_id) return false
  const isCurrent = (e: PricingEvent) => {
    const d = (e.data ?? {}) as { revision?: unknown }
    return e.kind === 'created' ? quote.revision === 1 : e.kind === 'priced' && Number(d.revision) === quote.revision
  }
  // The page's own events when they hold it (no second read); otherwise read them.
  let current = loaded?.find(isCurrent)
  if (!current) {
    const { data, error } = await createAdminClient()
      .from('quote_events')
      .select('kind, data')
      .eq('quote_id', quote.id)
      .in('kind', ['created', 'priced'])
      .returns<PricingEvent[]>()
    if (error || !data) return false
    current = data.find(isCurrent)
  }
  const locked = (current?.data as { locked?: unknown } | null | undefined)?.locked
  if (!Array.isArray(locked) || !locked.length) return false
  const settings = await getPricingSettings().catch(() => null)
  if (settings && locked.some((d) => !settings.qualified_discounts.includes(d))) return true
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
