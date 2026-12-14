import type { Metadata } from 'next'
import { BadgePercent } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { getDiscounts } from '@/lib/portal/admin/catalog'
import { dateShort, humanize, money0, num } from '@/lib/portal/admin/format'
import { one, type SearchParams } from '@/lib/portal/admin/params'
import { PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelNote, PanelStat } from '@/components/portal/admin/PagePanel'
import { Badge, Empty, hrefWith, PageHeader, Table, TBody, Td, Th, THead, Tr } from '@/components/portal/admin/ui'

export const metadata: Metadata = { title: 'Discounts' }

const BASE = '/portal/admin/discounts/'
const TABS = [
  { key: 'active', label: 'Active' },
  { key: 'all', label: 'All' },
  { key: 'expired', label: 'Expired & scheduled' },
] as const
/** The title bar's words for each tab. */
const TAB_TITLE: Record<(typeof TABS)[number]['key'], string> = {
  active: 'Active discounts',
  all: 'All discounts',
  expired: 'Expired & scheduled discounts',
}

export default async function AdminDiscountsPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePortalAdmin('discounts')
  const sp = await searchParams
  const tab = TABS.some((t) => t.key === one(sp.tab)) ? (one(sp.tab) as (typeof TABS)[number]['key']) : 'active'
  const all = await getDiscounts()
  const match = (status: string, key: string) => (key === 'all' ? true : key === 'active' ? status === 'ACTIVE' : status !== 'ACTIVE')
  const rows = all.filter((d) => match(d.status, tab)).sort((a, b) => b.sales - a.sales || (b.usageCount ?? 0) - (a.usageCount ?? 0))
  const tabHref = (key: (typeof TABS)[number]['key']) => hrefWith(BASE, {}, { tab: key })

  const used = all.filter((d) => d.orders > 0)
  return (
    <>
      <PageHeader
        title="Discounts"
        help={{
          what: 'Our discount codes and automatic discounts, live from Shopify (the system that runs our online store). To make or change a discount, use Shopify.',
          points: [
            'Orders and Sales count orders in our order history that used the code. Cancelled orders are left out.',
            'Sales is the full total of those orders, not the money the code took off.',
            'Automatic discounts apply by themselves, with no code, so their Orders and Sales show 0.',
          ],
        }}
      />

      <PagePanel
        title="Discounts"
        help={{
          what: 'Our discounts in numbers, and what the orders that used their codes add up to.',
          points: ['These count every discount, whatever the tab.', 'Press Active discounts to list them.'],
        }}
      >
        <PanelStat
          hero
          label="Active discounts"
          value={num(all.filter((d) => d.status === 'ACTIVE').length)}
          sub={`${num(all.length)} total`}
          href={tabHref('active')}
          active={tab === 'active'}
          help="Discounts customers can use right now. The small number counts all of them, including ended and future ones."
        />
        <PanelStat label="Codes used in history" value={num(used.length)} help="How many of these discounts had their code used on at least one order in our order history." />
        <PanelStat
          label="Orders with a code"
          value={num(used.reduce((n, d) => n + d.orders, 0))}
          help="Orders in our order history that used one of these codes. An order with two codes counts once for each code."
        />
        <PanelStat
          label="Sales from those orders"
          value={money0(used.reduce((n, d) => n + d.sales, 0))}
          help="The full totals of those orders, with tax and shipping, after refunds. It is not the money the codes took off."
        />
        <PanelNote>Live from Shopify. Order counts and sales come from orders in the history here that used each code.</PanelNote>
      </PagePanel>

      <PageBox
        icon={<BadgePercent />}
        title={TAB_TITLE[tab]}
        help={{
          what: 'The discounts in the tab you picked. The ones with the most sales come first, then the most used.',
          points: [
            'Active: customers can use it right now.',
            'Expired & scheduled: it has ended, or hasn’t started yet.',
            'All: every discount in Shopify.',
          ],
        }}
        helpLabel="the discount list"
        meta={`${num(rows.length)} discount${rows.length === 1 ? '' : 's'}`}
        tabsLabel="Discount tabs"
        tabs={TABS.map((t) => ({ key: t.key, label: t.label, count: all.filter((d) => match(d.status, t.key)).length, href: tabHref(t.key) }))}
        value={tab}
      >
        {rows.length ? (
          <Table>
            <THead>
              <Th>Discount</Th>
              <Th
                className="hidden @2xl:table-cell"
                help={{
                  what: 'The kind of deal.',
                  points: [
                    'Amount off: money or a percent off the price.',
                    'Buy X get Y: buy some items, get others free or cheaper.',
                    'Free shipping: no shipping cost.',
                    'App: made by an add-on app in Shopify.',
                  ],
                }}
              >
                Type
              </Th>
              <Th className="hidden @lg:table-cell">Status</Th>
              <Th className="hidden @5xl:table-cell">What it does</Th>
              <Th className="hidden @4xl:table-cell">Runs</Th>
              <Th align="right" className="hidden @md:table-cell" help="How many times the discount was used, all time, as Shopify counts it.">
                Uses
              </Th>
              <Th align="right">Orders</Th>
              <Th align="right" help="The full totals of orders in our order history that used this code, after refunds. Not the money the code took off.">
                Sales
              </Th>
            </THead>
            <TBody>
              {rows.map((d) => {
                const status = <Badge tone={d.status === 'ACTIVE' ? 'good' : d.status === 'SCHEDULED' ? 'info' : 'neutral'}>{humanize(d.status)}</Badge>
                return (
                  <Tr key={d.id}>
                    <Td className="max-w-[7rem] @xs:max-w-[9rem] @2xl:max-w-[12rem] @4xl:max-w-[16rem]">
                      <span className="block truncate font-semibold text-adm-ink">{d.codes[0] ?? d.title}</span>
                      {d.codes[0] && d.codes[0] !== d.title && <span className="block truncate text-[11px] text-adm-muted">{d.title}</span>}
                      {d.kind === 'automatic' && <span className="block text-[11px] text-adm-muted">Automatic</span>}
                      <span className="mt-0.5 block @lg:hidden">{status}</span>
                    </Td>
                    <Td muted className="hidden @2xl:table-cell">
                      {d.type}
                    </Td>
                    <Td className="hidden @lg:table-cell">{status}</Td>
                    <Td muted className="hidden max-w-[14rem] truncate @5xl:table-cell @6xl:max-w-[18rem]">
                      {d.summary ?? '—'}
                    </Td>
                    <Td muted className="hidden @4xl:table-cell">
                      {dateShort(d.startsAt)} – {d.endsAt ? dateShort(d.endsAt) : 'no end'}
                    </Td>
                    <Td align="right" className="hidden @md:table-cell">
                      {d.usageCount == null ? '—' : num(d.usageCount)}
                    </Td>
                    <Td align="right">{num(d.orders)}</Td>
                    <Td align="right" className="font-semibold text-adm-ink">
                      {money0(d.sales)}
                      {d.usageCount != null && (
                        <span className="block text-[11px] font-normal text-adm-muted @md:hidden">
                          {num(d.usageCount)} use{d.usageCount === 1 ? '' : 's'}
                        </span>
                      )}
                    </Td>
                  </Tr>
                )
              })}
            </TBody>
          </Table>
        ) : (
          <Empty>No discounts here.</Empty>
        )}
      </PageBox>
    </>
  )
}
