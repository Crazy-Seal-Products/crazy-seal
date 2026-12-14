import type { Metadata } from 'next'
import { ShoppingBag } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { channelLabel, getOrdersPage, ORDER_TABS, type OrderTab } from '@/lib/portal/admin/sales'
import { datesLabel, parsePeriod, periodLabel, periodParams } from '@/lib/portal/admin/ranges'
import { addressLine, dateShort, dayKey, legacyId, money, money0, num, timeOfDay } from '@/lib/portal/admin/format'
import { one, pageNum, pick, type SearchParams } from '@/lib/portal/admin/params'
import { RangeControl } from '@/components/portal/admin/RangeControl'
import { PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelBreakdown, PanelNote, PanelStat } from '@/components/portal/admin/PagePanel'
import {
  CellLink,
  Empty,
  FinancialBadge,
  FulfillmentBadge,
  hrefWith,
  PageHeader,
  Pagination,
  SearchBox,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
} from '@/components/portal/admin/ui'

export const metadata: Metadata = { title: 'Orders' }

const BASE = '/portal/admin/orders/'
/** The list's narrowest width (a 320px phone): a little less padding in the columns it shows. */
const TIGHT = '@max-xs:px-2'
/** The title bar's words for each tab. */
const TAB_TITLE: Record<OrderTab, string> = {
  all: 'All orders',
  open: 'Unfulfilled orders',
  unpaid: 'Unpaid orders',
  refunded: 'Refunded orders',
  draft: 'Draft orders',
  web: 'Online store orders',
}
/** What each tab holds: the points of the tabs' "?" and of the panel's By kind. */
const TAB_HELP: Record<Exclude<OrderTab, 'all'>, string> = {
  open: 'Unfulfilled: not shipped yet, or only partly shipped.',
  unpaid: 'Unpaid: we have not collected all the money yet.',
  refunded: 'Refunded: we gave back some or all of the money.',
  draft: 'Draft orders: made by our staff for a customer, for example on the phone.',
  web: 'Online store: placed by the customer on our website.',
}

export default async function AdminOrdersPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePortalAdmin('orders')
  const sp = await searchParams
  const q = one(sp.q)
  const tab = pick(sp.tab, ORDER_TABS, 'all')
  const today = dayKey(new Date())
  // Month to date, like every other page. The links that need every order (the orders waiting to ship,
  // search's See all) ask for range=all: Custom from the first order.
  const period = parsePeriod(sp, { today })
  const data = await getOrdersPage({ q, tab, period, page: pageNum(sp.page) })
  const params = { q, tab: tab === 'all' ? undefined : tab, ...periodParams(period, data.window) }
  // One day shows each order's time instead of its date.
  const daily = data.window.days === 1
  // A search inside some of the dates offers the same search over every date (an order outside them is easy to miss).
  const someDates = data.firstDay != null && (data.window.from > data.firstDay || data.window.to < today)
  const everyDate = q && someDates ? hrefWith(BASE, { q, tab: params.tab }, { range: 'all' }) : null
  const searchEvery = everyDate && (
    <CellLink href={everyDate} className="font-medium">
      Search every date
    </CellLink>
  )
  const rangeLabel = periodLabel(period.key, data.window, today)
  const when = period.key === 'custom' ? rangeLabel : `${rangeLabel} · ${datesLabel(data.window.from, data.window.to, today)}`
  const tabHref = (key: OrderTab) => hrefWith(BASE, params, { tab: key === 'all' ? undefined : key, page: undefined })
  return (
    <>
      <PageHeader
        title="Orders"
        help={{
          what: 'Every order from Shopify (the system that runs our online store), newest first. It has website orders and orders our staff made for customers.',
          points: [
            'Use the tabs to see one kind of order. The numbers on the tabs count the orders in the dates picked; the number beside Orders in the menu counts every order still to ship.',
            'The list starts on Month to date: the orders since the 1st of this month. Pick Today, Year to date (from January 1), or Custom for any dates.',
            'Searching looks in the dates picked. “Search every date” beside the search box looks through every order.',
            'The Sales number in the panel on the right adds up the orders shown. It counts tax and shipping, and takes off refunds.',
            'Cancelled orders count as $0. Test orders are left out.',
            'Click an order number to see everything about it, or a name to open that customer.',
          ],
        }}
        actions={<RangeControl value={period.key} window={data.window} today={today} min={data.firstDay} base={BASE} params={params} />}
      />

      <PagePanel
        title="Orders"
        help={{
          what: 'What the orders in the dates picked at the top add up to.',
          points: [
            'Sales adds up the orders in the list: the tab, the dates and the search picked.',
            'By kind counts the orders in the dates picked (and the search). Press one to list those orders.',
          ],
        }}
      >
        <PanelStat
          hero
          label="Sales"
          value={money0(data.sum)}
          sub={`${num(data.total)} order${data.total === 1 ? '' : 's'} · ${when}`}
          help="What the orders in the list add up to: the tab, the dates and the search picked. It counts tax and shipping, and takes off refunds. Cancelled orders count as $0."
        />
        <PanelBreakdown
          title="By kind"
          help={{
            what: 'How many orders of each kind are in the dates picked, and match the search. One order can be in more than one kind (an unfulfilled draft order, say). Press one to list those orders.',
            points: Object.values(TAB_HELP),
          }}
          rows={ORDER_TABS.map((t) => ({ label: t.label, value: data.counts[t.key], href: tabHref(t.key) }))}
        />
        <PanelNote>
          {q ? `Orders matching “${q}” in these dates. ` : ''}Cancelled orders count as $0. Test orders are left out.
        </PanelNote>
      </PagePanel>

      <PageBox
        icon={<ShoppingBag />}
        title={TAB_TITLE[tab]}
        help={{
          what: 'Each tab shows one group of orders. The number is how many orders are in it.',
          points: Object.values(TAB_HELP),
        }}
        helpLabel="the order tabs"
        meta={`${rangeLabel} · ${num(data.total)} order${data.total === 1 ? '' : 's'} · ${money0(data.sum)} in sales${q ? ` matching “${q}”` : ''}`}
        tabsLabel="Order tabs"
        tabs={ORDER_TABS.map((t) => ({ key: t.key, label: t.label, count: data.counts[t.key], href: tabHref(t.key) }))}
        value={tab}
        toolbar={
          <>
            <SearchBox base={BASE} params={params} value={q} placeholder="Order #, customer, email, product…" />
            {searchEvery && <span className="text-[12px]">{searchEvery}</span>}
          </>
        }
      >
        {data.rows.length ? (
          <Table>
            <THead>
              {/* Narrowest phones: the three columns shown give up a little padding, so the customer's
                  payment and shipping badges (“Partially refunded”) fit whole under the name. */}
              <Th className={TIGHT}>Order</Th>
              <Th className="hidden @sm:table-cell">{daily ? 'Time' : 'Date'}</Th>
              <Th className={TIGHT}>Customer</Th>
              <Th className="hidden @5xl:table-cell">Items</Th>
              <Th
                className="hidden @2xl:table-cell"
                help="Where the order came from: our website (Online store), or an order our staff made for a customer (Draft orders)."
              >
                Channel
              </Th>
              <Th className="hidden @6xl:table-cell">Ship to</Th>
              <Th className="hidden @md:table-cell" help="Has the customer paid? Blue: paid. Yellow: still waiting for money. Grey: some or all money given back. Red: the payment was cancelled or ran out.">
                Payment
              </Th>
              <Th className="hidden @md:table-cell" help="Has the order shipped? “Fulfilled” means shipped. Gold marks orders still to ship, and red marks cancelled orders.">Fulfillment</Th>
              <Th align="right" className={TIGHT} help="What the order is worth now: the total with tax and shipping, after refunds. Cancelled orders show $0.">
                Total
              </Th>
            </THead>
            <TBody>
              {data.rows.map((o) => (
                <Tr key={o.shopify_id}>
                  <Td className={TIGHT}>
                    <CellLink href={`${BASE}${legacyId(o.shopify_id)}/`}>{o.name}</CellLink>
                    <span className="block text-[11px] text-adm-muted @sm:hidden">{daily ? timeOfDay(o.shopify_created_at) : dateShort(o.shopify_created_at)}</span>
                  </Td>
                  <Td muted className="hidden @sm:table-cell">
                    {daily ? timeOfDay(o.shopify_created_at) : dateShort(o.shopify_created_at)}
                  </Td>
                  {/* Below md the badges set the column's width and the name is cut short to fit it (w-0
                      min-w-full: it takes the column's width without widening it), so the badges always show whole. */}
                  <Td className={`${TIGHT} @md:max-w-[13rem] @md:truncate`}>
                    <span className="block w-0 min-w-full truncate @md:contents">
                      {o.customer_shopify_id ? (
                        <CellLink href={`/portal/admin/customers/${legacyId(o.customer_shopify_id)}/`} className="font-medium text-adm-text">
                          {o.customer_display_name ?? o.email}
                        </CellLink>
                      ) : (
                        o.customer_display_name ?? o.email ?? '—'
                      )}
                    </span>
                    <span className="mt-0.5 flex flex-wrap gap-1 @md:hidden">
                      <FinancialBadge status={o.financial_status} />
                      <FulfillmentBadge status={o.fulfillment_status} cancelled={Boolean(o.cancelled_at)} />
                    </span>
                  </Td>
                  <Td muted className="hidden max-w-[16rem] truncate @5xl:table-cell">
                    {o.items}
                    {o.units > 0 && <span className="text-adm-faint"> · {o.units} unit{o.units === 1 ? '' : 's'}</span>}
                  </Td>
                  <Td muted className="hidden @2xl:table-cell">
                    {channelLabel(o.source_name).replace(' (phone & specialists)', '')}
                  </Td>
                  <Td muted className="hidden max-w-[10rem] truncate @6xl:table-cell">
                    {addressLine({ city: o.city, provinceCode: o.province })}
                  </Td>
                  <Td className="hidden @md:table-cell">
                    <FinancialBadge status={o.financial_status} />
                  </Td>
                  <Td className="hidden @md:table-cell">
                    <FulfillmentBadge status={o.fulfillment_status} cancelled={Boolean(o.cancelled_at)} />
                  </Td>
                  <Td align="right" className={`${TIGHT} font-semibold text-adm-ink`}>
                    {money(o.cancelled_at ? 0 : o.current_total_price ?? o.total_price)}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        ) : (
          <Empty>
            No orders match these filters{searchEvery ? ' in these dates' : ''}.{searchEvery && <> {searchEvery}</>}
          </Empty>
        )}
        <Pagination page={data.page} pages={data.pages} total={data.total} base={BASE} params={params} noun="orders" />
      </PageBox>
    </>
  )
}
