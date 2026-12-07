import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { compareLabel, getSalesOverview, parsePick, parseRange, periodLabel, RANGES, type Totals } from '@/lib/portal/admin/sales'
import { countNewApplications, getContractorList, getPortalAccounts } from '@/lib/portal/admin/dealers'
import { bucketLabel, dateLong, dateShort, dayKey, legacyId, money, money0, num, pct, timeOfDay } from '@/lib/portal/admin/format'
import {
  Badge,
  CellLink,
  delta,
  Empty,
  FinancialBadge,
  FulfillmentBadge,
  KV,
  PageHeader,
  Panel,
  Stat,
  StatGrid,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
} from '@/components/portal/admin/ui'
import { ColumnChart } from '@/components/portal/admin/charts'
import { SERIES } from '@/components/portal/admin/series'
import { BarList } from '@/components/portal/admin/BarList'
import { RangePicker } from '@/components/portal/admin/RangePicker'

// Same route segment as the admin layout, so its title template doesn't apply here.
export const metadata: Metadata = { title: { absolute: 'Overview | Crazy Seal Admin' } }

type SP = Promise<Record<string, string | string[] | undefined>>

export default async function AdminOverviewPage({ searchParams }: { searchParams: SP }) {
  await requirePortalAdmin('overview')
  const sp = await searchParams
  const range = parseRange(sp.range)
  const when = parsePick(sp)
  const day = range === 'day' ? when.day : undefined
  const [o, contractors, portal, newApps] = await Promise.all([
    getSalesOverview(range, range === 'custom' ? { from: when.from, to: when.to } : { day }),
    getContractorList(),
    getPortalAccounts(),
    countNewApplications(),
  ])
  const t = o.totals
  const p = o.previous
  const daily = range === 'day'
  const custom = range === 'custom'
  // Daily and Custom list their own orders below; the other ranges the newest ones.
  const listed = daily || custom
  const rangeLabel = periodLabel(range, o.window)
  const vs = p ? compareLabel(range, o.window) : undefined
  const d = (k: keyof Totals) => (p ? delta(t[k], p[k]) : null)
  const ordersHref = daily
    ? `/portal/admin/orders/?range=day${day ? `&day=${day}` : ''}`
    : custom
      ? `/portal/admin/orders/?range=custom&from=${o.window.from}&to=${o.window.to}`
      : '/portal/admin/orders/'

  const series = o.series.map((s) => ({
    key: s.key,
    label: bucketLabel(s.key, o.bucket),
    value: Math.round(s.sales * 100) / 100,
    detail: `${s.orders} order${s.orders === 1 ? '' : 's'}`,
  }))

  return (
    <>
      <PageHeader
        title="Overview"
        help={{
          what: 'A quick look at how sales are going. Pick the dates with the buttons at the top.',
          points: [
            '“Daily” shows one day, hour by hour. Use the arrows or the date box to pick another day.',
            '“Custom” shows any dates you like: pick a From date and a To date, then press Apply.',
            'The numbers come from our saved copy of the orders in Shopify (the system that runs our online store). That copy starts on the date shown under the title.',
            'Cancelled orders and test orders are left out of every number.',
            daily
              ? 'The small % shows the change from the day before. Red means it got worse.'
              : 'The small % shows the change from the same number of days just before. Red means it got worse.',
          ],
        }}
        description={
          <>
            {daily
              ? `${rangeLabel === 'Today' || rangeLabel === 'Yesterday' ? `${rangeLabel} · ` : ''}${dateLong(`${o.window.from}T12:00:00Z`)} · by hour`
              : `${custom ? 'Custom' : rangeLabel} · ${dateLong(`${o.window.from}T12:00:00Z`)} – ${dateLong(`${o.window.to}T12:00:00Z`)}`}
            {o.coverage.first && <span className="text-adm-faint"> · order history since {dateLong(o.coverage.first)}</span>}
          </>
        }
        actions={
          // data-tour: the welcome tour's stops on this page (src/components/onboarding/admin-tour.ts).
          <div data-tour="admin-range" className="contents">
            <RangePicker
              options={RANGES}
              value={range}
              day={o.window.from}
              custom={o.window}
              today={dayKey(new Date())}
              min={o.coverage.first ? dayKey(o.coverage.first) : null}
              base="/portal/admin/"
              params={{}}
            />
          </div>
        }
      />

      <div data-tour="admin-stats" className="contents">
      <StatGrid>
        <Stat
          hero
          label="Sales"
          value={money0(t.sales)}
          delta={d('sales')}
          deltaLabel={vs}
          sub={`${num(t.orders)} orders`}
          help="All the money from orders placed in the dates picked, with tax and shipping. Refunds are already taken off."
        />
        <Stat
          label="Orders"
          value={num(t.orders)}
          delta={d('orders')}
          deltaLabel={vs}
          sub={`${num(t.buyers)} customers`}
          help="How many orders were placed in the dates picked. The small number counts the different customers who bought."
        />
        <Stat
          label="Average order"
          value={money0(t.aov)}
          delta={d('aov')}
          deltaLabel={vs}
          help="Sales divided by the number of orders. It is what one order brings in, on average."
        />
        <Stat
          label="Units sold"
          value={num(t.units)}
          delta={d('units')}
          deltaLabel={vs}
          help="How many items were bought on those orders, counting each piece. Items that were refunded or taken off an order are not counted."
        />
        <Stat
          label="Discounts given"
          value={money0(t.discounts)}
          delta={d('discounts')}
          deltaLabel={vs}
          upIsGood={false}
          tone="info"
          help="Money taken off the price of those orders by discounts and discount codes. Here, a rise shows in red."
        />
        <Stat
          label="Refunded"
          value={money0(t.refunds)}
          delta={d('refunds')}
          deltaLabel={vs}
          upIsGood={false}
          tone="info"
          help="Money we gave back on orders placed in the dates picked. It counts on the day of the order, not the day of the refund."
        />
      </StatGrid>
      </div>

      <div data-tour="admin-charts" className="mt-2 grid gap-2 xl:grid-cols-3">
        <Panel
          title="Sales"
          meta={`${{ hour: 'By hour', day: 'Daily', week: 'Weekly', month: 'Monthly' }[o.bucket]} · totals after refunds, incl. tax & shipping`}
          tone="sales"
          className="xl:col-span-2"
          bodyClassName="pt-2"
          help={{
            what: `Sales over the dates picked. Each bar is one ${{ hour: 'hour', day: 'day', week: 'week (starting Monday)', month: 'month' }[o.bucket]}.`,
            points: [
              'Point at or tap a bar to see its sales and number of orders.',
              'Click “Show data table” under the chart to see the numbers as a list.',
            ],
          }}
        >
          <ColumnChart data={series} valueLabel="Sales" color={SERIES.revenue} height={250} />
        </Panel>

        <div className="grid gap-2">
          <Panel
            title="Sales by channel"
            meta={rangeLabel}
            help={{
              what: 'Where the sales came from, in the dates picked.',
              points: [
                'Online store: the customer bought on our website.',
                'Draft orders: our staff made the order for the customer, for example on the phone.',
                'Point of sale: sold in person.',
              ],
            }}
          >
            <BarList
              rows={o.channels.map((c) => ({ key: c.key, label: c.label, value: c.sales, meta: `${c.orders} order${c.orders === 1 ? '' : 's'}` }))}
              limit={4}
            />
          </Panel>
          <Panel
            title="Needs fulfillment"
            meta={`${o.openCount} open`}
            tone="dealers"
            help={{
              what: 'Orders we still need to ship (“fulfill” means ship). This counts orders from every date, not just the dates picked.',
              points: [
                'Unfulfilled: nothing sent yet. Partially fulfilled: some items sent.',
                'Only the newest 6 are listed. Click View all to see every one.',
              ],
            }}
            actions={
              <Link href="/portal/admin/orders/?tab=open" className="text-[11.5px] font-medium text-adm-muted hover:text-adm-ink">
                View all
              </Link>
            }
          >
            {o.open.length ? (
              <ul className="divide-y divide-adm-line-soft">
                {o.open.map((r) => (
                  <li key={r.shopify_id} className="flex items-center gap-2 px-3 py-1.5 text-[12.5px]">
                    <CellLink href={`/portal/admin/orders/${legacyId(r.shopify_id)}/`}>{r.name}</CellLink>
                    <span className="min-w-0 flex-1 truncate text-adm-muted">{r.customer_display_name ?? r.email}</span>
                    <span className="text-[11px] text-adm-faint">{dateShort(r.shopify_created_at)}</span>
                    <FulfillmentBadge status={r.fulfillment_status} />
                  </li>
                ))}
              </ul>
            ) : (
              <Empty>Every order is fulfilled.</Empty>
            )}
          </Panel>
        </div>
      </div>

      <div className="mt-2 grid gap-2 xl:grid-cols-2">
        <Panel
          title="Top products"
          meta={rangeLabel}
          help="The products that brought in the most money in the dates picked. The money is for the items only, without shipping or tax. Refunded items are taken off."
          actions={
            <Link href="/portal/admin/products/" className="text-[11.5px] font-medium text-adm-muted hover:text-adm-ink">
              All products
            </Link>
          }
        >
          <BarList
            rows={o.products.map((r) => ({ key: r.key, label: r.label, value: r.sales, meta: `${num(r.units ?? 0)} unit${r.units === 1 ? '' : 's'} · ${r.orders} order${r.orders === 1 ? '' : 's'}`, href: r.href }))}
            color={SERIES.volume}
            limit={8}
          />
        </Panel>

        <Panel
          title={listed ? `Orders · ${rangeLabel}` : 'Recent orders'}
          meta={listed ? `${num(o.recentCount)} placed` : undefined}
          helpLabel={daily ? 'Orders on this day' : custom ? 'Orders in these dates' : undefined}
          help={
            daily
              ? 'Orders placed on this day, newest first. Only the newest 8 are listed. Click View all for the rest.'
              : custom
                ? 'Orders placed in the dates picked, newest first. Only the newest 8 are listed. Click View all for the rest.'
                : 'The 8 newest orders, from any date. Click an order number to open it.'
          }
          actions={
            <Link href={ordersHref} className="text-[11.5px] font-medium text-adm-muted hover:text-adm-ink">
              {listed ? 'View all' : 'All orders'}
            </Link>
          }
        >
          {o.recent.length ? (
            <Table>
              <THead>
                <Th>Order</Th>
                <Th>Customer</Th>
                <Th className="hidden @2xl:table-cell">Items</Th>
                <Th className="hidden @sm:table-cell">Payment</Th>
                <Th align="right">Total</Th>
              </THead>
              <TBody>
                {o.recent.map((r) => (
                  <Tr key={r.shopify_id}>
                    <Td>
                      <CellLink href={`/portal/admin/orders/${legacyId(r.shopify_id)}/`}>{r.name}</CellLink>
                      <span className="ml-1.5 hidden text-[11px] text-adm-faint @xs:inline">{daily ? timeOfDay(r.shopify_created_at) : dateShort(r.shopify_created_at)}</span>
                    </Td>
                    <Td className="max-w-[7rem] truncate @xs:max-w-[10rem]">{r.customer_display_name ?? r.email ?? '—'}</Td>
                    <Td muted className="hidden max-w-[12rem] truncate @2xl:table-cell">
                      {r.items}
                    </Td>
                    <Td className="hidden @sm:table-cell">
                      <FinancialBadge status={r.financial_status} />
                    </Td>
                    <Td align="right" className="font-semibold text-adm-ink">
                      {money(r.current_total_price ?? r.total_price)}
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          ) : (
            <Empty>{daily ? 'No orders on this day.' : custom ? 'No orders in these dates.' : 'No orders yet.'}</Empty>
          )}
        </Panel>
      </div>

      <div className="mt-2 grid items-start gap-2 lg:grid-cols-2 xl:grid-cols-3">
        <Panel
          title="Top states"
          meta={`${rangeLabel} · ship-to`}
          help="Sales in the dates picked, by the state the order was shipped to. “—” means the order had no shipping address."
        >
          <BarList rows={o.states.map((s) => ({ key: s.key, label: s.label, value: s.sales, meta: `${s.orders} order${s.orders === 1 ? '' : 's'}` }))} limit={6} />
        </Panel>
        <Panel
          title="Discount codes used"
          meta={rangeLabel}
          help={{
            what: 'Discount codes used on orders in the dates picked.',
            points: [
              'Each bar is the full total of those orders, not the money the code took off.',
              'If an order used more than one code, it counts only under the first one.',
            ],
          }}
        >
          <BarList
            rows={o.discountCodes.map((c) => ({ key: c.key, label: c.label, value: c.sales, meta: `${c.orders} order${c.orders === 1 ? '' : 's'}` }))}
            limit={6}
            empty="No discount codes used in this range."
          />
        </Panel>
        <Panel
          title="Contractors"
          tone="dealers"
          className="lg:col-span-2 xl:col-span-1"
          help={{
            what: 'Our contractors and dealers at a glance. These numbers do not follow the dates picked at the top.',
            points: [
              'Each % shows that amount as a share of all our sales over the same time.',
              '“Orders tagged Dealer” are orders our sales reps marked “Dealer”. Top rep is the rep with the most sales on those orders.',
              'Pro Hub is where contractors sign in on our website. “Active” means they signed in in the last 30 days.',
            ],
          }}
          actions={
            <Link href="/portal/admin/dealers/contractors/" className="inline-flex items-center gap-1 text-[11.5px] font-medium text-adm-muted hover:text-adm-ink">
              Contractors <ArrowRight className="h-3 w-3" />
            </Link>
          }
        >
          <KV
            rows={[
              ['Contractors', `${num(contractors.summary.count)} · ${num(contractors.summary.listed)} listed publicly`],
              ['Contractor lifetime spend', `${money0(contractors.summary.lifetime)} (${pct(contractors.summary.lifetimeShare)})`],
              [
                `Orders tagged Dealer since ${o.coverage.first ? dateShort(o.coverage.first) : 'start'}`,
                `${money0(contractors.summary.dealerOrderSales)} (${pct(contractors.summary.dealerOrderShare)})`,
              ],
              [
                'Top rep',
                contractors.reps[0] ? `${contractors.reps[0].label} · ${num(contractors.reps[0].orders)} order${contractors.reps[0].orders === 1 ? '' : 's'} · ${money0(contractors.reps[0].sales)}` : '—',
              ],
              [`Contractor sales, last ${contractors.recentDays} days`, `${money0(contractors.summary.recentSales)} (${pct(contractors.summary.recentShare)})`],
              ['Pro Hub accounts', `${num(portal.summary.total)} · ${portal.summary.active30} active in 30 days`],
              [
                'New dealer applications',
                newApps ? (
                  <Link href="/portal/admin/dealers/applications/" className="hover:underline">
                    <Badge tone="gold">{newApps} to review</Badge>
                  </Link>
                ) : (
                  'None waiting'
                ),
              ],
            ]}
          />
        </Panel>
      </div>
    </>
  )
}
