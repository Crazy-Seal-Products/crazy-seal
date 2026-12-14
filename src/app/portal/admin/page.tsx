import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { getSalesOverview, type Totals } from '@/lib/portal/admin/sales'
import { comparedWith, datesLabel, parsePeriod, periodLabel, periodParams } from '@/lib/portal/admin/ranges'
import { countNewApplications, getContractorList, getPortalAccounts } from '@/lib/portal/admin/dealers'
import { bucketLabel, dateLong, dateShort, dayKey, legacyId, money, money0, num, pct, timeOfDay } from '@/lib/portal/admin/format'
import {
  Badge,
  CellLink,
  delta,
  Empty,
  FinancialBadge,
  FulfillmentBadge,
  hrefWith,
  KV,
  PageHeader,
  Panel,
  Stat,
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
import { RangeControl } from '@/components/portal/admin/RangeControl'

// Same route segment as the admin layout, so its title template doesn't apply here.
export const metadata: Metadata = { title: { absolute: 'Overview | Crazy Seal Admin' } }

type SP = Promise<Record<string, string | string[] | undefined>>

export default async function AdminOverviewPage({ searchParams }: { searchParams: SP }) {
  await requirePortalAdmin('overview')
  const sp = await searchParams
  const today = dayKey(new Date())
  const period = parsePeriod(sp, { today })
  const [o, contractors, portal, newApps] = await Promise.all([
    getSalesOverview(period),
    getContractorList(period),
    getPortalAccounts(),
    countNewApplications(),
  ])
  const t = o.totals
  // One day (Today, or one day picked with Custom) charts by hour and lists times.
  const daily = o.window.days === 1
  const custom = o.key === 'custom'
  const rangeLabel = periodLabel(o.key, o.window, today)
  // Today and Custom list their own orders below; month and year to date the newest ones.
  const listed = o.key === 'today' || custom
  // The order list shows times instead of dates only when it lists one day's orders (not, say, month to date's
  // newest orders on the 1st, which can be from last month).
  const timesOnly = daily && listed
  // A one-day view still names its range ("Month to date" on the 1st), or says Today or Yesterday.
  const dayName = !custom || rangeLabel === 'Today' || rangeLabel === 'Yesterday' ? rangeLabel : null
  // The comparisons there's saved history for: the period before, then the same days last year.
  const compared = o.compare.flatMap((c) => (c.totals ? [{ ...c, totals: c.totals }] : []))
  const noLastYear = o.compare.some((c) => c.kind === 'lastYear' && !c.totals)
  const vs = (k: keyof Totals) => compared.map((c) => ({ delta: delta(t[k], c.totals[k]), label: c.brief, full: c.label, dates: datesLabel(c.window.from, c.window.to, today) }))
  const versus = comparedWith(compared, today)
  // "View all" opens the same dates; month and year to date list the newest orders from any date, so "All orders" opens every date.
  const ordersHref = hrefWith('/portal/admin/orders/', listed ? periodParams(period, o.window) : { range: 'all' }, {})

  const series = o.series.map((s) => ({
    key: s.key,
    label: bucketLabel(s.key, o.bucket),
    value: Math.round(s.sales * 100) / 100,
    detail: `${s.orders} order${s.orders === 1 ? '' : 's'}`,
  }))

  // Keep the comparison dates and history available in the Overview help.
  const showing = [
    daily
      ? `${dayName ? `${dayName} · ` : ''}${dateLong(`${o.window.from}T12:00:00Z`)} · by hour`
      : `${custom ? 'Custom' : rangeLabel} · ${dateLong(`${o.window.from}T12:00:00Z`)} – ${dateLong(`${o.window.to}T12:00:00Z`)}`,
    versus,
    noLastYear ? 'last year isn’t in the saved order history yet' : null,
    o.coverage.first ? `order history since ${dateLong(o.coverage.first)}` : null,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <>
      <PageHeader
        title="Overview"
        big
        help={{
          what: 'A quick look at how sales are going. Pick the dates with the buttons at the top.',
          points: [
            showing,
            'Today shows sales by hour. Month to date starts on the 1st of this month and Year to date starts on January 1.',
            'For a custom range, choose the first and last day on the calendar or type the dates, then press Apply.',
            'The percentages compare the selected dates with earlier periods. Red means the result got worse.',
            'We exclude cancelled and test orders. Comparisons are available only for dates in our saved Shopify order history.',
          ],
        }}
        actions={
          // data-tour: the welcome tour's stops on this page (src/components/onboarding/admin-tour.ts).
          <div data-tour="admin-range" className="contents">
            <RangeControl value={o.key} window={o.window} today={today} min={o.coverage.first ? dayKey(o.coverage.first) : null} base="/portal/admin/" params={{}} />
          </div>
        }
      />

      {/* The sidebar and Activity rail can take up to 504px. Size the tiles to the space left. */}
      <div data-tour="admin-stats" className="@container">
        <div className="grid grid-cols-2 gap-2 @min-[36rem]:grid-cols-3 @min-[72rem]:grid-cols-6">
          <Stat
            big
            hero
            label="Sales"
            value={money0(t.sales)}
            compare={vs('sales')}
            sub={`${num(t.orders)} orders`}
            help="All the money from orders placed in the dates picked, with tax and shipping. Refunds are already taken off."
          />
          <Stat
            big
            label="Orders"
            value={num(t.orders)}
            compare={vs('orders')}
            sub={`${num(t.buyers)} customers`}
            help="How many orders were placed in the dates picked. The small number counts the different customers who bought."
          />
          <Stat
            big
            label="Average order"
            value={money0(t.aov)}
            compare={vs('aov')}
            help="Sales divided by the number of orders. It is what one order brings in, on average."
          />
          <Stat
            big
            label="Units sold"
            value={num(t.units)}
            compare={vs('units')}
            help="How many items were bought on those orders, counting each piece. Items that were refunded or taken off an order are not counted."
          />
          <Stat
            big
            label="Discounts given"
            value={money0(t.discounts)}
            compare={vs('discounts')}
            upIsGood={false}
            tone="info"
            help="Money taken off the price of those orders by discounts and discount codes. Here, a rise shows in red."
          />
          <Stat
            big
            label="Refunded"
            value={money0(t.refunds)}
            compare={vs('refunds')}
            upIsGood={false}
            tone="info"
            help="Money we gave back on orders placed in the dates picked. It counts on the day of the order, not the day of the refund."
          />
        </div>
      </div>

      <div data-tour="admin-charts" className="mt-2 grid gap-2 xl:grid-cols-3">
        <Panel
          big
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
            big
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
            big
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
              <Link href="/portal/admin/orders/?tab=open&range=all" className="text-[11.5px] font-medium text-adm-muted hover:text-adm-ink">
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
          big
          title="Top products"
          meta={rangeLabel}
          help="The products that brought in the most money in the dates picked. The money is for the items only, without shipping or tax. Refunded items are taken off."
          actions={
            <Link href={hrefWith('/portal/admin/products/', periodParams(period, o.window), {})} className="text-[11.5px] font-medium text-adm-muted hover:text-adm-ink">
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
          big
          title={listed ? `Orders · ${rangeLabel}` : 'Recent orders'}
          meta={listed ? `${num(o.recentCount)} placed` : undefined}
          helpLabel={timesOnly ? 'Orders on this day' : custom ? 'Orders in these dates' : undefined}
          help={
            timesOnly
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
                      <span className="ml-1.5 hidden text-[11px] text-adm-faint @xs:inline">{timesOnly ? timeOfDay(r.shopify_created_at) : dateShort(r.shopify_created_at)}</span>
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
            <Empty>{timesOnly ? 'No orders on this day.' : custom ? 'No orders in these dates.' : 'No orders yet.'}</Empty>
          )}
        </Panel>
      </div>

      <div className="mt-2 grid items-start gap-2 lg:grid-cols-2 xl:grid-cols-3">
        <Panel
          big
          title="Top states"
          meta={`${rangeLabel} · ship-to`}
          help="Sales in the dates picked, by the state the order was shipped to. “—” means the order had no shipping address."
        >
          <BarList rows={o.states.map((s) => ({ key: s.key, label: s.label, value: s.sales, meta: `${s.orders} order${s.orders === 1 ? '' : 's'}` }))} limit={6} />
        </Panel>
        <Panel
          big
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
          big
          title="Contractors"
          tone="dealers"
          className="lg:col-span-2 xl:col-span-1"
          help={{
            what: 'Our contractors and dealers at a glance. “Contractor sales” follows the dates picked at the top; the other numbers don’t.',
            points: [
              'Each % shows that amount as a share of all our sales over the same time.',
              '“Orders tagged Dealer” are orders our sales reps marked “Dealer”. Top rep is the rep with the most sales on those orders.',
              'Pro Hub is where contractors sign in on our website. “Active” means they signed in in the last 30 days.',
            ],
          }}
          actions={
            <Link
              href={hrefWith('/portal/admin/dealers/contractors/', period.key === 'mtd' ? {} : periodParams(period, o.window), {})}
              className="inline-flex items-center gap-1 text-[11.5px] font-medium text-adm-muted hover:text-adm-ink"
            >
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
              [`Contractor sales, ${rangeLabel}`, `${money0(contractors.summary.rangeSales)} (${pct(contractors.summary.rangeShare)})`],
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
