import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { BuyerQuoteView } from '@/components/quotes/BuyerQuoteView'
import { getPortalAdmin } from '@/lib/portal/admin/auth'
import { getPricingSettings } from '@/lib/pricing/settings'
import { sweepEndedCheckoutsSoon } from '@/lib/quotes/checkout'
import { getQuoteByToken } from '@/lib/quotes/data'
import { addQuoteEvent } from '@/lib/quotes/events'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

/** The buyer's private quote link: never indexed. */
export const metadata: Metadata = {
  title: 'Your Crazy Seal quote',
  robots: { index: false, follow: false, nocache: true },
}

/**
 * The buyer's quote (/quote/<token>/), drawn by BuyerQuoteView: the 72-hour
 * price lock, the materials and how to order (through a sales rep; there is
 * no checkout on the site). ?saved=email|rep comes from the builder. The
 * first time someone other than staff opens it, it's stamped viewed
 * (viewed_at and a 'viewed' event).
 */
export default async function BuyerQuotePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ saved?: string }> }) {
  const quote = await getQuoteByToken((await params).token)
  // After the sign-in (or the quote) is read, so the page is a request-time one: closes ended
  // offers' checkouts after this response, at most once a minute per server.
  sweepEndedCheckoutsSoon()
  if (!quote) notFound()
  const saved = (await searchParams).saved

  if (!quote.viewed_at && !(await getPortalAdmin())) {
    const { data } = await createAdminClient().from('quotes').update({ viewed_at: new Date().toISOString() }).eq('id', quote.id).is('viewed_at', null).select('id')
    if (data?.length) await addQuoteEvent(quote.id, 'viewed', 'The buyer opened the quote', { actor: quote.name })
  }

  const hours = (await getPricingSettings().catch(() => null))?.offer_hours ?? 72
  return <BuyerQuoteView quote={quote} now={new Date().getTime()} hours={hours} saved={saved} />
}
