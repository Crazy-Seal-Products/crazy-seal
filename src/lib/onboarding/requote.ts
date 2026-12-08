import { createAdminClient } from '@/lib/supabase/admin'
import { contractorQualified } from './data'

/**
 * Whether a contractor's quote, as priced now (its current revision), was
 * priced without a discount that needed Qualified (the `locked` list its
 * pricing event recorded, src/lib/quotes/create.ts: 'created' for revision 1,
 * 'priced' with its revision after that) and the contractor is Qualified now.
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
  return contractorQualified(quote.contractor_id)
}
