import type { Metadata } from 'next'
import { Package } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { getProductsWithStats } from '@/lib/portal/admin/catalog'
import { getCoverage } from '@/lib/portal/admin/sales'
import { comparedWith, comparisonsFor, covers, datesLabel, parsePeriod, periodLabel, periodParams, windowFor } from '@/lib/portal/admin/ranges'
import { dateLong, dateShort, dayKey, money, money0, num } from '@/lib/portal/admin/format'
import { one, type SearchParams } from '@/lib/portal/admin/params'
import { RangeControl } from '@/components/portal/admin/RangeControl'
import { PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelNote, PanelStat } from '@/components/portal/admin/PagePanel'
import { Badge, CellLink, delta, Empty, hrefWith, PageHeader, Table, TBody, Td, Th, THead, Tr } from '@/components/portal/admin/ui'

export const metadata: Metadata = { title: 'Products' }

const BASE = '/portal/admin/products/'
const STATUS = [
  { key: 'active', label: 'Active' },
  { key: 'all', label: 'All' },
  { key: 'archived', label: 'Archived & draft' },
] as const
/** The title bar's words for each tab. */
const STATUS_TITLE: Record<(typeof STATUS)[number]['key'], string> = {
  active: 'Active products',
  all: 'All products',
  archived: 'Archived & draft products',
}

function price(p: { priceRangeV2: { minVariantPrice: { amount: string }; maxVariantPrice: { amount: string } } }) {
  const min = Number(p.priceRangeV2.minVariantPrice.amount)
  const max = Number(p.priceRangeV2.maxVariantPrice.amount)
  return min === max ? money(min) : `${money0(min)} – ${money0(max)}`
}

export default async function AdminProductsPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePortalAdmin('products')
  const sp = await searchParams
  const status = STATUS.some((s) => s.key === one(sp.status)) ? (one(sp.status) as (typeof STATUS)[number]['key']) : 'active'
  const today = dayKey(new Date())
  const period = parsePeriod(sp, { today })
  const coverage = await getCoverage()
  const firstDay = coverage.first ? dayKey(coverage.first) : null
  const w = windowFor(period, { today, firstDay })
  // The period before and the same days last year, each only when the order history covers all of its days.
  const comparisons = comparisonsFor(period.key, w)
  const covered = comparisons.filter((c) => covers(firstDay, c.window))
  const noLastYear = comparisons.some((c) => c.kind === 'lastYear' && !covers(firstDay, c.window))
  const { products: all, totals, compared } = await getProductsWithStats(w, covered.map((c) => c.window))
  const inTab = (p: { status: string }, key: (typeof STATUS)[number]['key']) => (key === 'all' ? true : key === 'active' ? p.status === 'ACTIVE' : p.status !== 'ACTIVE')
  const products = all.filter((p) => inTab(p, status))
  const vs = (k: 'units' | 'sales') =>
    covered.map((c, i) => ({ delta: delta(totals[k], compared[i][k]), label: c.brief, full: c.label, dates: datesLabel(c.window.from, c.window.to, today) }))
  const versus = comparedWith(covered, today)
  const dates = datesLabel(w.from, w.to, today)
  const rangeLabel = periodLabel(period.key, w, today)

  const salesAll = all.reduce((n, p) => n + p.stats.sales, 0)
  const top = all[0]
  const statusParam = status === 'active' ? undefined : status
  const tab = (key: (typeof STATUS)[number]['key']) => hrefWith(BASE, periodParams(period, w), { status: key, page: undefined })
  const active = all.filter((p) => p.status === 'ACTIVE').length

  return (
    <>
      <PageHeader
        title="Products"
        help={{
          what: 'Everything we sell in our online store, and how much of each has sold. Click a product to see more about it.',
          points: [
            'The product list comes straight from Shopify (the system that runs our online store). To change a product, change it in Shopify.',
            `Sales come from our order history, which starts on ${dateLong(coverage.first)}. Cancelled and test orders are not counted.`,
            'Product sales are what the items sold for, minus refunds. Tax, shipping and discounts on the whole order are not included.',
            'The dates start on Month to date: from the 1st of this month. Pick Today, Year to date (from January 1), or Custom for any dates you like.',
            'The small % numbers compare with the same days before (yesterday for Today, the same days last month for Month to date) and with the same days last year. Red means it went down.',
            'Active (blue) means it is for sale. Draft and Archived (grey) products are hidden from customers.',
          ],
        }}
        actions={<RangeControl value={period.key} window={w} today={today} min={firstDay} base={BASE} params={{ status: statusParam }} />}
      />

      <PagePanel
        title="Products"
        help={{
          what: 'How our products sold in the dates picked at the top, and how many are for sale.',
          points: [
            'Product sales, Units sold and Top seller count the dates picked. The small % numbers compare them with earlier dates.',
            'They count every product, whatever the tab.',
            'Press Active products to list them.',
          ],
        }}
      >
        <PanelStat
          hero
          label="Product sales"
          value={money0(totals.sales)}
          compare={vs('sales')}
          sub="Line items, before order-level discounts"
          help="What all items sold for in the dates picked, minus refunds. Products since removed from Shopify, and custom items on orders our staff made, still count. Tax, shipping and discounts on the whole order are not included."
        />
        <PanelStat
          label="Units sold"
          value={num(totals.units)}
          compare={vs('units')}
          help="How many items we sold in the dates picked, including products since removed from Shopify and custom items on orders our staff made. Refunded items are taken off."
        />
        <PanelStat
          label="Top seller"
          value={<span className="block whitespace-normal text-[15px] leading-snug">{top?.stats.picked.sales ? top.title : '—'}</span>}
          sub={top?.stats.picked.sales ? money0(top.stats.picked.sales) : undefined}
          help="The product that brought in the most money in the dates picked. Underneath: how much."
        />
        <PanelStat
          label="Active products"
          value={num(active)}
          sub={`${num(all.length)} in the catalog`}
          href={tab('active')}
          active={status === 'active'}
          help="Products that are switched on for sale in Shopify. Underneath: all products, including drafts and archived ones."
        />
        <PanelNote>
          {`${period.key === 'custom' ? '' : `${rangeLabel} · `}${dates}`}
          {versus && `, ${versus}`}.{noLastYear && ' Last year isn’t in the saved order history yet.'} Live catalog from Shopify; sales from orders since {dateLong(coverage.first)}.
        </PanelNote>
      </PagePanel>

      <PageBox
        icon={<Package />}
        title={STATUS_TITLE[status]}
        help={{
          what: 'The products in the tab you picked. The ones that sold the most in the dates picked come first, then the best sellers of all time.',
          points: [
            'Active: for sale now. Archived & draft: hidden from customers. All: both.',
            'Units and Sales are for the dates picked at the top. “All” means our whole order history.',
            'Last sold is the date of the latest order with the product.',
          ],
        }}
        helpLabel="the product list"
        meta={`${num(products.length)} product${products.length === 1 ? '' : 's'} · ${money0(salesAll)} all-time sales of the products in the catalog`}
        tabsLabel="Product tabs"
        tabs={STATUS.map((s) => ({ key: s.key, label: s.label, count: all.filter((p) => inTab(p, s.key)).length, href: tab(s.key) }))}
        value={status}
      >
        {products.length ? (
          <Table>
            <THead>
              <Th>Product</Th>
              <Th className="hidden @3xl:table-cell">Status</Th>
              <Th align="right" className="hidden @xl:table-cell">Price</Th>
              <Th align="right" className="hidden @5xl:table-cell" help="How many versions the product comes in, like different sizes or colours.">
                Variants
              </Th>
              <Th align="right" className="hidden @6xl:table-cell" help="How many we have in stock, as Shopify counts it. “Not tracked” means Shopify does not count stock for it.">
                Inventory
              </Th>
              <Th align="right" className="hidden @xs:table-cell" help={`How many sold in the dates picked (${dates}). Refunded items are taken off.`}>
                Units
              </Th>
              <Th align="right" help={`What they sold for in the dates picked (${dates}), minus refunds.`}>
                Sales
              </Th>
              <Th align="right" className="hidden @2xl:table-cell" help="How many sold in our whole order history.">
                Units all
              </Th>
              <Th align="right" className="hidden @2xl:table-cell" help="What they sold for in our whole order history.">
                Sales all
              </Th>
              <Th className="hidden @4xl:table-cell">Last sold</Th>
            </THead>
            <TBody>
              {products.map((p) => {
                const img = p.featuredMedia?.preview?.image?.url
                return (
                  <Tr key={p.id}>
                    <Td className="max-w-[10rem] @md:max-w-[14rem] @6xl:max-w-[20rem]">
                      <span className="flex items-center gap-2.5">
                        <span className="grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded border border-adm-line bg-white">
                          {img ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={`${img}${img.includes('?') ? '&' : '?'}width=80`} alt="" className="h-full w-full object-contain" loading="lazy" />
                          ) : null}
                        </span>
                        <CellLink href={`${BASE}${p.legacyResourceId}/`} className="min-w-0 truncate">
                          {p.title}
                        </CellLink>
                      </span>
                    </Td>
                    <Td className="hidden @3xl:table-cell">
                      <Badge tone={p.status === 'ACTIVE' ? 'good' : 'neutral'}>{p.status === 'ACTIVE' ? 'Active' : p.status === 'DRAFT' ? 'Draft' : 'Archived'}</Badge>
                    </Td>
                    <Td align="right" className="hidden @xl:table-cell">
                      {price(p)}
                    </Td>
                    <Td align="right" muted className="hidden @5xl:table-cell">
                      {p.variantsCount.count}
                    </Td>
                    <Td align="right" muted className="hidden @6xl:table-cell">
                      {p.tracksInventory ? num(p.totalInventory) : 'Not tracked'}
                    </Td>
                    <Td align="right" className="hidden @xs:table-cell">
                      {num(p.stats.picked.units)}
                    </Td>
                    <Td align="right" className="font-semibold text-adm-ink">
                      {money0(p.stats.picked.sales)}
                      <span className="block text-[11px] font-normal text-adm-muted @xs:hidden">
                        {num(p.stats.picked.units)} unit{p.stats.picked.units === 1 ? '' : 's'}
                      </span>
                    </Td>
                    <Td align="right" muted className="hidden @2xl:table-cell">
                      {num(p.stats.units)}
                    </Td>
                    <Td align="right" className="hidden @2xl:table-cell">
                      {money0(p.stats.sales)}
                    </Td>
                    <Td muted className="hidden @4xl:table-cell">
                      {dateShort(p.stats.lastSoldAt)}
                    </Td>
                  </Tr>
                )
              })}
            </TBody>
          </Table>
        ) : (
          <Empty>No products here.</Empty>
        )}
      </PageBox>
    </>
  )
}
