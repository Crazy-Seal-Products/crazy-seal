import type { Metadata } from 'next'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { channelLabel, getOrdersPage, ORDER_TABS, parsePick, periodLabel, RANGES } from '@/lib/portal/admin/sales'
import { addressLine, dateShort, dayKey, legacyId, money, money0, num, timeOfDay } from '@/lib/portal/admin/format'
import { one, pageNum, pick, type SearchParams } from '@/lib/portal/admin/params'
import { RangePicker } from '@/components/portal/admin/RangePicker'
import {
  CellLink,
  Empty,
  FinancialBadge,
  FulfillmentBadge,
  InfoTip,
  PageHeader,
  Pagination,
  Panel,
  SearchBox,
  Segmented,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Toolbar,
  Tr,
} from '@/components/portal/admin/ui'

export const metadata: Metadata = { title: 'Orders' }

const BASE = '/portal/admin/orders/'

export default async function AdminOrdersPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePortalAdmin('orders')
  const sp = await searchParams
  const q = one(sp.q)
  const tab = pick(sp.tab, ORDER_TABS, 'all')
  const range = pick(sp.range, RANGES, 'all')
  const when = parsePick(sp)
  const day = range === 'day' ? when.day : undefined
  const from = range === 'custom' ? when.from : undefined
  const to = range === 'custom' ? when.to : undefined
  const params = { q, tab: tab === 'all' ? undefined : tab, range: range === 'all' ? undefined : range, day, from, to }
  const data = await getOrdersPage({ q, tab, range, pick: { day, from, to }, page: pageNum(sp.page) })
  const daily = range === 'day'
  // Daily and Custom name their dates at the top; the other ranges' buttons already say them.
  const named = daily || range === 'custom'

  return (
    <>
      <PageHeader
        title="Orders"
        help={{
          what: 'Every order from Shopify (the system that runs our online store), newest first. It has website orders and orders our staff made for customers.',
          points: [
            'Use the tabs to see one kind of order, and the date buttons to pick the dates. “All history” is the default. “Custom” lets you pick any From and To dates, then press Apply.',
            'The sales amount at the top adds up the orders shown. It counts tax and shipping, and takes off refunds.',
            'Cancelled orders count as $0. Test orders are left out.',
            'Click an order number to see everything about it, or a name to open that customer.',
          ],
        }}
        description={`${named ? `${periodLabel(range, data.window)} · ` : ''}${num(data.total)} orders · ${money0(data.sum)} in sales${q ? ` matching “${q}”` : ''}`}
      >
        <Toolbar>
          <Segmented options={ORDER_TABS.map((t) => ({ ...t, count: data.counts[t.key] }))} value={tab} param="tab" base={BASE} params={params} />
          <InfoTip
            label="the order tabs"
            className="-ml-1.5"
            help={{
              what: 'Each tab shows one group of orders. The number is how many orders are in it.',
              points: [
                'Unfulfilled: not shipped yet, or only partly shipped.',
                'Unpaid: we have not collected all the money yet.',
                'Refunded: we gave back some or all of the money.',
                'Draft orders: made by our staff for a customer, for example on the phone.',
                'Online store: placed by the customer on our website.',
              ],
            }}
          />
          <RangePicker
            options={RANGES}
            value={range}
            day={data.window.from}
            custom={data.window}
            today={dayKey(new Date())}
            min={data.firstDay}
            base={BASE}
            params={{ ...params, day: undefined, from: undefined, to: undefined }}
          />
          <SearchBox base={BASE} params={params} value={q} placeholder="Order #, customer, email, product…" />
        </Toolbar>
      </PageHeader>

      <Panel>
        {data.rows.length ? (
          <Table>
            <THead>
              <Th>Order</Th>
              <Th>{daily ? 'Time' : 'Date'}</Th>
              <Th>Customer</Th>
              <Th className="hidden @4xl:table-cell">Items</Th>
              <Th
                className="hidden @2xl:table-cell"
                help="Where the order came from: our website (Online store), or an order our staff made for a customer (Draft orders)."
              >
                Channel
              </Th>
              <Th className="hidden @5xl:table-cell">Ship to</Th>
              <Th help="Has the customer paid? Blue: paid. Yellow: still waiting for money. Grey: some or all money given back. Red: the payment was cancelled or ran out.">
                Payment
              </Th>
              <Th help="Has the order shipped? “Fulfilled” means shipped. Gold marks orders still to ship, and red marks cancelled orders.">Fulfillment</Th>
              <Th align="right" help="What the order is worth now: the total with tax and shipping, after refunds. Cancelled orders show $0.">
                Total
              </Th>
            </THead>
            <TBody>
              {data.rows.map((o) => (
                <Tr key={o.shopify_id}>
                  <Td>
                    <CellLink href={`${BASE}${legacyId(o.shopify_id)}/`}>{o.name}</CellLink>
                  </Td>
                  <Td muted>{daily ? timeOfDay(o.shopify_created_at) : dateShort(o.shopify_created_at)}</Td>
                  <Td className="max-w-[13rem] truncate">
                    {o.customer_shopify_id ? (
                      <CellLink href={`/portal/admin/customers/${legacyId(o.customer_shopify_id)}/`} className="font-medium text-adm-text">
                        {o.customer_display_name ?? o.email}
                      </CellLink>
                    ) : (
                      o.customer_display_name ?? o.email ?? '—'
                    )}
                  </Td>
                  <Td muted className="hidden max-w-[16rem] truncate @4xl:table-cell">
                    {o.items}
                    {o.units > 0 && <span className="text-adm-faint"> · {o.units} units</span>}
                  </Td>
                  <Td muted className="hidden @2xl:table-cell">
                    {channelLabel(o.source_name).replace(' (phone & specialists)', '')}
                  </Td>
                  <Td muted className="hidden @5xl:table-cell">
                    {addressLine({ city: o.city, provinceCode: o.province })}
                  </Td>
                  <Td>
                    <FinancialBadge status={o.financial_status} />
                  </Td>
                  <Td>
                    <FulfillmentBadge status={o.fulfillment_status} cancelled={Boolean(o.cancelled_at)} />
                  </Td>
                  <Td align="right" className="font-semibold text-adm-ink">
                    {money(o.cancelled_at ? 0 : o.current_total_price ?? o.total_price)}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        ) : (
          <Empty>No orders match these filters.</Empty>
        )}
        <Pagination page={data.page} pages={data.pages} total={data.total} base={BASE} params={params} noun="orders" />
      </Panel>
    </>
  )
}
