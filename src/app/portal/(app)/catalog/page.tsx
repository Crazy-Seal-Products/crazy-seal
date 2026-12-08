import type { Metadata } from 'next'
import Link from 'next/link'
import { Calculator, Layers } from 'lucide-react'
import { requirePortal } from '@/lib/contractor/guard'
import { loadContractorPricing } from '@/lib/contractor/product-pricing'
import { can } from '@/lib/contractor/roles'
import { discountLabel } from '@/lib/pricing/types'
import { portalDiscountName } from '@/components/quotes/portal-quote-rows'
import { CatalogTabs } from '@/components/contractor/catalog/CatalogTabs'
import { CatalogView } from '@/components/contractor/catalog/CatalogView'
import { PriceList } from '@/components/contractor/catalog/PriceList'
import { LockedDiscountNote } from '@/components/contractor/onboarding/LockedDiscountNote'
import { ViewHeader, type Help } from '@/components/portal/ui'
import { portalButton, portalGhostButton } from '@/components/portal/portal-styles'

export const metadata: Metadata = { title: 'Catalog' }

type SearchParams = Promise<Record<string, string | string[] | undefined>>

/**
 * Crazy Seal's products at this contractor's prices (/portal/catalog/), in
 * two tabs: the Catalog (Thermo's product cards by category: packshot, what
 * it does, coverage, the store's sizes and colors priced for them, data
 * sheets) and the Price list (retail and project bands, their discount and
 * orders to the next level). ?tab=prices opens the price list. Prices are
 * the quote builder's: pricing_settings.price_list less the contractor's
 * best discount.
 */
export default async function PortalCatalogPage({ searchParams }: { searchParams: SearchParams }) {
  const viewer = await requirePortal('catalog.view')
  const sp = await searchParams
  const data = await loadContractorPricing(viewer)
  const canQuote = can(viewer.role, 'quotes.create')
  const discount = data.discount ? { pct: data.discount.pct, label: `${discountLabel(portalDiscountName(data.discount.name), data.discount.pct)} off` } : null
  const retailUnder = (data.priceList.bands[0]?.minSqft ?? 1500).toLocaleString('en-US')
  const help: Help = {
    what: 'Every Crazy Seal product with your price: what you pay Crazy Seal on a quote you build here.',
    points: [
      'Your price is Crazy Seal’s full price with your discount taken off; the full price shows crossed out.',
      `The price depends on the roof’s size: the small-roof price for RV roofs and roofs under ${retailUnder} sq ft, and project prices by size for bigger roofs.`,
      'The ruler lines on each product say how far it goes, the same as your quotes count it.',
      'Proposals you give customers don’t show these prices: they show your price with your own markup.',
    ],
  }

  return (
    <>
      <ViewHeader
        kicker="Crazy Seal products"
        title="Catalog"
        description="Every product in the Crazy Seal system at your price, with how far it goes and its data sheets. Your discount comes off the full price on every quote."
        help={help}
      >
        <Link href="/portal/systems/" className={portalGhostButton}>
          <Layers className="h-4 w-4" /> Roof systems
        </Link>
        {canQuote && (
          <Link href="/portal/quotes/new/" className={portalButton}>
            <Calculator className="h-4 w-4" /> Build a quote
          </Link>
        )}
      </ViewHeader>
      <LockedDiscountNote locked={data.locked} />
      <CatalogTabs
        initial={sp.tab === 'prices' ? 'prices' : 'catalog'}
        catalog={<CatalogView pricing={data.pricing} priceList={data.priceList} coverage={data.coverage} discount={discount} canQuote={canQuote} />}
        prices={<PriceList settings={data.settings} orders={data.orderCount} discount={data.discount} canQuote={canQuote} levelsWait={data.levelsWait} />}
      />
    </>
  )
}
