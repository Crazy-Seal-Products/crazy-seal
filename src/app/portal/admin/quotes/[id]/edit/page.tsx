import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { adminCan, requirePortalAdmin } from '@/lib/portal/admin/auth'
import { getRepRoster, repForAdmin } from '@/lib/portal/admin/reps'
import { loadPricing } from '@/lib/pricing/load'
import { adminClientPricing, adminQuoteContractorContext } from '@/lib/quotes/admin-builder'
import { getQuote } from '@/lib/quotes/data'
import { quoteUrl } from '@/lib/quotes/token'
import { repSeesQuote, staffCanEdit } from '@/lib/quotes/types'
import { StaffQuoteBuilder } from '@/components/quotes/admin/StaffQuoteBuilder'
import { BackLink, Empty, PageHeader, Panel } from '@/components/portal/admin/ui'

type Params = Promise<{ id: string }>

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const q = await getQuote((await params).id)
  return { title: q ? `Edit ${q.number}` : 'Edit quote' }
}

/**
 * Edit before checkout (Admin > Quotes > a quote > Edit): the staff
 * builder, opened on the quote's own answers, for any quote staff can still
 * change (staffCanEdit: open or at checkout, not paid, not a contractor's own
 * portal quote). Saving goes through updateStaffQuote.
 */
export default async function EditAdminQuotePage({ params }: { params: Params }) {
  const admin = await requirePortalAdmin('quotes')
  const quote = await getQuote((await params).id)
  if (!quote) notFound()
  const roster = await getRepRoster()
  const me = repForAdmin(admin, roster)
  if (admin.role === 'sales_rep' && !repSeesQuote(quote, me?.id ?? null)) notFound()
  if (!staffCanEdit(quote)) redirect(`/portal/admin/quotes/${quote.id}/`)

  const [ctx, showCost] = await Promise.all([
    loadPricing().catch((err) => {
      console.error('[admin quotes] pricing load failed', err)
      return null
    }),
    adminCan('pricing'),
  ])
  const contractor =
    ctx && quote.audience === 'contractor' && quote.contractor_id
      ? await adminQuoteContractorContext(quote.contractor_id, { ctx, showCost, roster }).catch((err) => {
          console.error('[admin quotes] contractor load failed', err)
          return null
        })
      : null
  if (!ctx || (quote.audience === 'contractor' && !contractor)) {
    return (
      <>
        <BackLink href={`/portal/admin/quotes/${quote.id}/`}>{quote.number}</BackLink>
        <PageHeader title={`Edit ${quote.number}`} help="Change a quote before the customer pays. Its prices couldn’t load just now, so try again in a minute." />
        <Panel>
          <Empty>Prices aren’t available right now (the price book, the Shopify catalog or the contractor couldn’t be read). Try again in a minute.</Empty>
        </Panel>
      </>
    )
  }
  const limit = ctx.settings.rep_max_discount_pct
  const o = quote.price_override

  return (
    <StaffQuoteBuilder
      publicPricing={adminClientPricing(ctx, { audience: 'public' }, showCost)}
      showCost={showCost}
      hours={ctx.settings.offer_hours}
      canSearchCustomers={false}
      repMaxDiscountPct={admin.role === 'sales_rep' && limit < 99.99 ? limit : null}
      initial={contractor}
      myRepName={me?.id ? (me.name ?? null) : null}
      blocked={null}
      editing={{
        id: quote.id,
        number: quote.number,
        revision: quote.revision,
        audience: quote.audience,
        buyer: { name: quote.name, email: quote.email, phone: quote.phone ?? '', company: quote.company ?? '' },
        inputs: quote.inputs,
        shipTo: quote.ship_to,
        notes: quote.notes ?? '',
        staffPrice: o ? { discountPct: o.discountPct != null ? String(o.discountPct) : '', freight: o.freight != null ? String(o.freight) : '', reason: o.reason } : null,
        link: quoteUrl(quote.token),
        payUrl: quote.invoice_url && quote.draft_revision === quote.revision ? quote.invoice_url : null,
        expiresAt: quote.expires_at,
      }}
    />
  )
}
