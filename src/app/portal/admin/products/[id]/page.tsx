import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { getProductDetail } from '@/lib/portal/admin/catalog'
import { dateLong, dateShort, money, money0, monthLabel, num, shopifyAdminUrl } from '@/lib/portal/admin/format'
import { ChartColumn, Info, Layers, Receipt } from 'lucide-react'
import { BackLink, Badge, CellLink, Empty, ExternalButton, HelpLabel, KV, PageHeader, Table, Tag, TBody, Td, Th, THead, Tr } from '@/components/portal/admin/ui'
import { BoxSection, PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelGrid, PanelStat } from '@/components/portal/admin/PagePanel'
import { ColumnChart } from '@/components/portal/admin/charts'
import { SERIES } from '@/components/portal/admin/series'

type Params = Promise<{ id: string }>

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const detail = await getProductDetail((await params).id).catch(() => null)
  return { title: detail?.product.title ?? 'Product' }
}

export default async function AdminProductPage({ params }: { params: Params }) {
  await requirePortalAdmin('products')
  const { id } = await params
  const detail = await getProductDetail(id)
  if (!detail) notFound()
  const { product: p, variantStats, monthly, recent, totals } = detail
  const images = p.media.nodes.map((m) => m.preview?.image?.url).filter(Boolean) as string[]

  return (
    <>
      <BackLink href="/portal/admin/products/">Products</BackLink>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {p.title}
            <Badge tone={p.status === 'ACTIVE' ? 'good' : 'neutral'}>{p.status === 'ACTIVE' ? 'Active' : p.status === 'DRAFT' ? 'Draft' : 'Archived'}</Badge>
          </span>
        }
        helpLabel="this product"
        help={{
          what: 'One product from our online store, and how it has sold.',
          points: [
            'Active (blue) means it is for sale. Draft and Archived (grey) mean it is hidden from customers.',
            'Sales numbers come from our order history. Cancelled and test orders are not counted.',
            'Store page opens it on our online store. Open in Shopify (the system that runs our store) opens it where you can change it.',
            'Who makes it, its type, and when it was created and last updated are on the Details tab.',
            'The tabs switch between its sales chart, its variants, its recent orders and its details. Its totals are in the panel on the right (the Summary button on smaller screens).',
          ],
        }}
        actions={
          <>
            {p.onlineStoreUrl && <ExternalButton href={p.onlineStoreUrl}>Store page</ExternalButton>}
            <ExternalButton href={shopifyAdminUrl('products', p.id)}>Open in Shopify</ExternalButton>
          </>
        }
      />

      <PagePanel
        title="Product"
        help={{
          what: 'How this product has sold, and what it costs.',
          points: ['Sales, Units sold and Orders cover our whole order history. Cancelled and test orders are not counted.', 'Price is the price in Shopify now.'],
        }}
      >
        <PanelStat
          hero
          label="Sales"
          value={money0(totals.sales)}
          sub="in the order history here"
          help="What this product sold for in our whole order history, minus refunds. Tax, shipping and discounts on the whole order are not included."
        />
        <PanelGrid>
          <PanelStat compact label="Units sold" value={num(totals.units)} help="How many of this product we sold in our whole order history. Refunded items are taken off." />
          <PanelStat compact label="Orders" value={num(totals.orders)} help="How many orders had this product in them. Cancelled orders are not counted." />
        </PanelGrid>
        <PanelStat
          label="Price"
          value={money(Number(p.priceRangeV2.minVariantPrice.amount))}
          sub={p.variantsCount.count > 1 ? `from · ${p.variantsCount.count} variants` : undefined}
          help="The price in Shopify. If the product comes in several versions (variants), this is the lowest price."
        />
      </PagePanel>

      <PageBox
        tabsLabel="Product details"
        views={[
          {
            id: 'sales',
            label: 'Sales',
            icon: <ChartColumn />,
            title: 'Sales by month',
            help: 'What this product sold for in each month. Point at a bar to see how many were sold that month.',
            content: (
              <BoxSection>
                {monthly.length ? (
                  <ColumnChart
                    data={monthly.map((m) => ({ key: m.key, label: monthLabel(m.key), value: Math.round(m.sales * 100) / 100, detail: `${m.units} unit${m.units === 1 ? '' : 's'}` }))}
                    valueLabel="Product sales"
                    color={SERIES.revenue}
                  />
                ) : (
                  <Empty>No sales in the order history yet.</Empty>
                )}
              </BoxSection>
            ),
          },
          {
            id: 'variants',
            label: 'Variants',
            icon: <Layers />,
            count: p.variantsCount.count,
            title: 'Variants',
            meta: `${p.variantsCount.count} ${p.variantsCount.count === 1 ? 'version' : 'versions'} of this product`,
            help: {
              what: 'The versions this product comes in, like sizes or colours, and how much each has sold.',
              points: ['A crossed-out price is the old price. It shows when the item is on sale.', 'Units sold and Sales cover our whole order history, minus refunds.'],
            },
            content: (
              <Table>
                <THead>
                  <Th>Variant</Th>
                  <Th className="hidden @xl:table-cell" help="SKU (stock code): the short code we use to tell each item apart.">
                    SKU
                  </Th>
                  <Th align="right" className="hidden @md:table-cell">
                    Price
                  </Th>
                  <Th align="right" className="hidden @2xl:table-cell">Inventory</Th>
                  <Th align="right" className="hidden @md:table-cell">
                    Units sold
                  </Th>
                  <Th align="right">Sales</Th>
                </THead>
                <TBody>
                  {p.variants.nodes.map((v) => {
                    const s = variantStats.get(v.id)
                    return (
                      <Tr key={v.id}>
                        <Td className="max-w-[9rem] font-medium text-adm-ink @3xl:max-w-[16rem]">
                          <span className="block truncate">{v.title === 'Default Title' ? p.title : v.title}</span>
                          <span className="block truncate text-[11px] font-normal text-adm-muted @md:hidden">
                            {money(Number(v.price))} · {num(s?.units ?? 0)} unit{(s?.units ?? 0) === 1 ? '' : 's'}
                          </span>
                        </Td>
                        <Td muted className="hidden @xl:table-cell">
                          {v.sku || '—'}
                        </Td>
                        <Td align="right" className="hidden @md:table-cell">
                          {money(Number(v.price))}
                          {v.compareAtPrice && Number(v.compareAtPrice) > Number(v.price) && (
                            <span className="block text-[11px] text-adm-faint line-through @xl:ml-1 @xl:inline">{money(Number(v.compareAtPrice))}</span>
                          )}
                        </Td>
                        <Td align="right" muted className="hidden @2xl:table-cell">
                          {p.tracksInventory ? num(v.inventoryQuantity) : '—'}
                        </Td>
                        <Td align="right" className="hidden @md:table-cell">
                          {num(s?.units ?? 0)}
                        </Td>
                        <Td align="right" className="font-semibold text-adm-ink">
                          {money0(s?.sales ?? 0)}
                        </Td>
                      </Tr>
                    )
                  })}
                </TBody>
              </Table>
            ),
          },
          {
            id: 'orders',
            label: 'Recent orders',
            icon: <Receipt />,
            count: recent.length,
            title: 'Recent orders',
            meta: `latest ${recent.length}`,
            help: 'The latest orders with this product, up to 25, newest first. Units and Sales are for this product only, not the whole order.',
            content: (
              <>
                {recent.length ? (
                  <Table>
                    <THead>
                      <Th>Order</Th>
                      <Th className="hidden @md:table-cell">Date</Th>
                      <Th>Customer</Th>
                      <Th className="hidden @2xl:table-cell">Variant</Th>
                      <Th align="right" className="hidden @md:table-cell">
                        Units
                      </Th>
                      <Th align="right">Sales</Th>
                    </THead>
                    <TBody>
                      {recent.map((r, i) => (
                        <Tr key={`${r.name}-${i}`}>
                          <Td>
                            <CellLink href={`/portal/admin/orders/${r.legacyId}/`}>{r.name}</CellLink>
                            <span className="block text-[11px] text-adm-muted @md:hidden">{dateShort(r.created)}</span>
                          </Td>
                          <Td muted className="hidden @md:table-cell">
                            {dateShort(r.created)}
                          </Td>
                          <Td className="max-w-[7rem] truncate @xs:max-w-[8rem] @xl:max-w-[12rem]">{r.customer ?? '—'}</Td>
                          <Td muted className="hidden max-w-[14rem] truncate @2xl:table-cell">
                            {r.variant && r.variant !== 'Default Title' ? r.variant : '—'}
                          </Td>
                          <Td align="right" className="hidden @md:table-cell">
                            {num(r.units)}
                          </Td>
                          <Td align="right" className="font-semibold text-adm-ink">
                            {money(r.sales)}
                            <span className="block text-[11px] font-normal text-adm-muted @md:hidden">
                              {num(r.units)} unit{r.units === 1 ? '' : 's'}
                            </span>
                          </Td>
                        </Tr>
                      ))}
                    </TBody>
                  </Table>
                ) : (
                  <Empty>No orders yet.</Empty>
                )}
              </>
            ),
          },
          {
            id: 'details',
            label: 'Details',
            icon: <Info />,
            title: 'Details',
            help: {
              what: 'Facts about this product from Shopify: who makes it, its type, its web-link name, stock, tags, dates, description and pictures.',
              points: ['To change any of it, use Open in Shopify at the top.'],
            },
            content: (
              <>
                <BoxSection flush>
                  <KV
                    rows={[
                      [<HelpLabel key="v" help="The company that makes it, as set in Shopify.">Vendor</HelpLabel>, p.vendor || '—'],
                      [<HelpLabel key="pt" help="The kind of product, as set in Shopify. It helps sort products.">Type</HelpLabel>, p.productType || '—'],
                      [<HelpLabel key="h" help="The short name Shopify uses for this product in web links.">Handle</HelpLabel>, p.handle],
                      [
                        <HelpLabel key="i" help="How many we have in stock, for all versions together. “Not tracked” means Shopify does not count stock for it.">
                          Inventory
                        </HelpLabel>,
                        p.tracksInventory ? num(p.totalInventory) : 'Not tracked',
                      ],
                      [
                        <HelpLabel key="t" help="Labels added in Shopify to sort and find products.">
                          Tags
                        </HelpLabel>,
                        p.tags.length ? <span className="flex flex-wrap justify-end gap-1">{p.tags.map((t) => <Tag key={t}>{t}</Tag>)}</span> : '—',
                      ],
                      ['Created', dateLong(p.createdAt)],
                      ['Updated', dateLong(p.updatedAt)],
                    ]}
                  />
                  {p.description && <p className="border-t border-adm-line px-3 py-2 text-[12.5px] leading-relaxed text-adm-text">{p.description}</p>}
                </BoxSection>
                {images.length > 0 && (
                  <BoxSection flush title="Media" meta={`${images.length}`} help="The product’s pictures in Shopify.">
                    <div className="grid grid-cols-4 gap-1.5 px-3 pb-3 @md:grid-cols-6 @3xl:grid-cols-8 @5xl:grid-cols-10">
                      {images.map((src) => (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img key={src} src={`${src}${src.includes('?') ? '&' : '?'}width=240`} alt="" className="aspect-square w-full rounded border border-adm-line bg-white object-contain" loading="lazy" />
                      ))}
                    </div>
                  </BoxSection>
                )}
              </>
            ),
          },
        ]}
      />
    </>
  )
}
