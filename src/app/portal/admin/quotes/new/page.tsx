import type { Metadata } from 'next'
import { adminCan, requirePortalAdmin } from '@/lib/portal/admin/auth'
import { one, type SearchParams } from '@/lib/portal/admin/params'
import { getRepRoster, repForAdmin } from '@/lib/portal/admin/reps'
import { allCustomers } from '@/lib/portal/admin/sales'
import { loadPricing } from '@/lib/pricing/load'
import { adminClientPricing, adminQuoteContractorContext } from '@/lib/quotes/admin-builder'
import { StaffQuoteBuilder } from '@/components/quotes/admin/StaffQuoteBuilder'
import { BackLink, Empty, PageHeader, Panel } from '@/components/portal/admin/ui'

export const metadata: Metadata = { title: 'New quote' }

/**
 * Staff build a quote on a call (Quotes section, so Sales reps too, for any
 * customer and any contractor), one question at a time, and send it with
 * its pay link (StaffQuoteBuilder). ?contractor=<id> opens it on that
 * contractor (the button on their page and on Sales reps). Costs reach the
 * browser only for roles that can open Pricing.
 */
export default async function NewAdminQuotePage({ searchParams }: { searchParams: SearchParams }) {
  const admin = await requirePortalAdmin('quotes')
  const contractorParam = one((await searchParams).contractor)
  const [ctx, showCost, canSearchCustomers, roster] = await Promise.all([
    loadPricing().catch((err) => {
      console.error('[admin quotes] pricing load failed', err)
      return null
    }),
    adminCan('pricing'),
    adminCan('customers'),
    getRepRoster(),
  ])
  if (!ctx) {
    return (
      <>
        <BackLink href="/portal/admin/quotes/">Quotes</BackLink>
        <PageHeader title="New quote" help="Make a price quote for a customer or a contractor. Prices couldn’t load just now, so try again in a minute." />
        <Panel>
          <Empty>Prices aren’t available right now (the price book or the Shopify catalog couldn’t be read). Try again in a minute.</Empty>
        </Panel>
      </>
    )
  }
  // The customer search reads the store's customers; start loading them now so the first search is quick.
  if (canSearchCustomers) void allCustomers().catch(() => undefined)

  const me = repForAdmin(admin, roster)
  const myRepId = me?.id ?? null
  const initial = contractorParam
    ? await adminQuoteContractorContext(contractorParam, { ctx, showCost, roster }).catch((err) => {
        console.error('[admin quotes] contractor load failed', err)
        return null
      })
    : null
  const limit = ctx.settings.rep_max_discount_pct

  return (
    <StaffQuoteBuilder
      publicPricing={adminClientPricing(ctx, { audience: 'public' }, showCost)}
      showCost={showCost}
      hours={ctx.settings.offer_hours}
      canSearchCustomers={canSearchCustomers}
      repMaxDiscountPct={admin.role === 'sales_rep' && limit < 99.99 ? limit : null}
      initial={initial}
      myRepName={myRepId ? (me?.name ?? null) : null}
      blocked={
        admin.role === 'sales_rep' && !myRepId
          ? 'Your login isn’t linked to a sales rep yet, so a quote you save wouldn’t show in your Quotes. Ask an admin to link it on Sales reps.'
          : null
      }
    />
  )
}
