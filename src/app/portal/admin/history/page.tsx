import type { Metadata } from 'next'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { bucketKey, customerName, datesLabel, getCoverage, getCustomerInsights, getHistory, parsePick, shiftDay, windowFor, type HistoryBucket } from '@/lib/portal/admin/sales'
import { dateLong, dayKey, dayLabel, legacyId, money0, monthLabel, num, pct, weekdayLabel } from '@/lib/portal/admin/format'
import { pick, type SearchParams } from '@/lib/portal/admin/params'
import { RangePicker } from '@/components/portal/admin/RangePicker'
import {
  Badge,
  CellLink,
  Empty,
  PageHeader,
  Panel,
  Segmented,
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

export const metadata: Metadata = { title: 'Sales history' }

const BASE = '/portal/admin/history/'

const VIEWS = [
  { key: 'day', label: 'Daily' },
  { key: 'week', label: 'Weekly' },
  { key: 'month', label: 'Monthly' },
] as const

/** The dates the history covers: all of it (the default), a recent span, or Custom dates. */
const RANGES = [
  { key: '30d', label: '30 days' },
  { key: '90d', label: '90 days' },
  { key: 'ytd', label: 'Year to date' },
  { key: 'all', label: 'All history' },
  { key: 'custom', label: 'Custom' },
] as const

/** With All history, Daily shows this many days; weeks and months go back to the start of the history. */
const DAILY_DAYS = 90
/** With picked dates, Daily shows at most this many days (the latest ones). */
const MAX_DAILY_DAYS = 366

const NOUN: Record<HistoryBucket, { one: string; title: string }> = {
  day: { one: 'day', title: 'Daily' },
  week: { one: 'week', title: 'Weekly' },
  month: { one: 'month', title: 'Monthly' },
}

export default async function AdminHistoryPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePortalAdmin('history')
  const sp = await searchParams
  const view: HistoryBucket = pick(sp.view, VIEWS, 'month')
  const range = pick(sp.range, RANGES, 'all')
  const when = parsePick(sp)
  const coverage = await getCoverage()
  const firstDay = coverage.first ? dayKey(coverage.first) : null
  // Picked dates (anything but All history), never before the history starts.
  const picked = range === 'all' ? null : windowFor(range, firstDay, { from: when.from, to: when.to })
  const within = picked && firstDay && picked.from < firstDay ? { ...picked, from: firstDay > picked.to ? picked.to : firstDay } : picked
  const [all, insights] = await Promise.all([getHistory(view, within), getCustomerInsights()])
  const dailyDays = within ? MAX_DAILY_DAYS : DAILY_DAYS
  const periods = view === 'day' ? all.slice(-dailyDays) : all
  const today = dayKey(new Date())
  const keyOf = (day: string) => (view === 'month' ? day.slice(0, 7) : bucketKey(day, view))
  const current = keyOf(today)
  const startDay = within?.from ?? firstDay
  const first = startDay ? keyOf(startDay) : null
  const startsMidway = startDay != null && (view === 'month' ? !startDay.endsWith('-01') : view === 'week' && first !== startDay)
  // The last week or month of picked dates that end before it does.
  const endsMidway = within != null && within.to < today && view !== 'day' && keyOf(shiftDay(within.to, 1)) === keyOf(within.to)
  const partial = (key: string) =>
    key === current && (!within || within.to >= today)
      ? view === 'day'
        ? 'so far'
        : 'to date'
      : key === first && startsMidway
        ? `from ${dayLabel(startDay!)}`
        : within && endsMidway && key === keyOf(within.to)
          ? `to ${dayLabel(within.to)}`
          : null
  const dates = within ? datesLabel(within.from, within.to) : null
  const capped = view === 'day' && all.length > periods.length
  const params = { view: view === 'month' ? undefined : view }
  const rangeParams = { range: range === 'all' ? undefined : range, from: range === 'custom' ? when.from : undefined, to: range === 'custom' ? when.to : undefined }
  const label = (key: string) => (view === 'day' ? weekdayLabel(key) : view === 'week' ? `Week of ${dayLabel(key)}` : monthLabel(key))
  const tick = (key: string) => (view === 'day' ? dayLabel(key) : view === 'week' ? `Wk ${dayLabel(key)}` : monthLabel(key))
  const best = [...all].sort((a, b) => b.sales - a.sales)[0]
  const sales = all.reduce((n, m) => n + m.sales, 0)
  const orders = all.reduce((n, m) => n + m.orders, 0)
  const months = new Set(all.map((m) => m.key.slice(0, 7))).size
  const noun = NOUN[view]
  const since = dateLong(coverage.first)
  const chartMeta = view === 'day' ? (within ? `${dates}${capped ? `, latest ${MAX_DAILY_DAYS} days` : ''}` : `last ${DAILY_DAYS} days`) : within ? dates! : 'orders in the history here'

  return (
    <>
      <PageHeader
        title="Sales history"
        description={
          within
            ? `${dates} · orders by ${noun.one}, plus all-time customer value straight from Shopify (back to 2019).`
            : 'Orders by day, week or month from the history kept here, plus all-time customer value straight from Shopify (back to 2019).'
        }
        help={{
          what: 'Our sales over time, by day, week or month, so you can compare one time with another.',
          points: [
            'Pick Daily, Weekly or Monthly at the top right. With All history, Daily shows the last 90 days.',
            'Pick the dates next to it: 30 days, 90 days, Year to date, All history, or Custom. Custom lets you pick any From and To dates, then press Apply.',
            'The dates change the order numbers, the sales chart and the breakdown table. The customer numbers stay all-time.',
            'Sales are order totals after refunds, with tax and shipping. Cancelled and test orders are not counted.',
            `Order numbers come from our order history, which starts on ${since}.`,
            'Customer numbers come straight from Shopify (the system that runs our online store), so they go back further.',
          ],
        }}
        actions={
          <>
            <Segmented options={VIEWS} value={view} param="view" base={BASE} params={rangeParams} />
            <RangePicker
              options={RANGES}
              value={range}
              day={today}
              custom={within ?? undefined}
              today={today}
              min={firstDay}
              base={BASE}
              params={params}
            />
          </>
        }
      >
        <StatGrid>
          <Stat
            label="All-time customer sales"
            value={money0(insights.lifetime)}
            sub={`${num(insights.buyers)} purchasing customers`}
            help="Everything our customers have ever spent with us, as Shopify counts it. It goes back further than our order history."
          />
          <Stat
            label="Avg. lifetime value"
            value={money0(insights.avgLtv)}
            sub="per purchasing customer"
            help="What one customer spends with us in total, on average. All-time customer sales divided by the customers who have bought."
          />
          <Stat
            label="Repeat rate"
            value={pct(insights.repeatRate)}
            sub={`${num(insights.repeat)} repeat buyers`}
            help="Of the customers who have bought from us, the share who ordered more than once."
          />
          <Stat
            label={within ? 'Orders in these dates' : 'Orders in history'}
            value={num(orders)}
            sub={`${money0(sales)} · ${months} month${months === 1 ? '' : 's'}`}
            tone="info"
            help={
              within
                ? `All orders placed from ${dateLong(`${within.from}T12:00:00Z`)} to ${dateLong(`${within.to}T12:00:00Z`)}. Cancelled and test orders are not counted. Underneath: their total sales and how many months they touch.`
                : `All orders in our order history, since ${since}. Cancelled and test orders are not counted. Underneath: their total sales and how many months they cover.`
            }
          />
          <Stat
            label={`Best ${noun.one}`}
            value={best?.sales ? label(best.key) : '—'}
            sub={best?.sales ? money0(best.sales) : undefined}
            tone="info"
            help={`The ${noun.one} with the highest sales ${within ? 'in the dates picked' : 'in our whole order history'}. Underneath: its sales.`}
          />
          <Stat
            label={within ? 'Avg. order (these dates)' : 'Avg. order (history)'}
            value={money0(orders ? sales / orders : 0)}
            tone="info"
            help={`The average order: total sales divided by the number of orders, ${within ? 'in the dates picked' : 'in our whole order history'}.`}
          />
        </StatGrid>
      </PageHeader>

      <div className="grid gap-2 xl:grid-cols-2">
        <Panel
          title={`Sales by ${noun.one}`}
          meta={chartMeta}
          tone="sales"
          bodyClassName="pt-2"
          help={`Our sales for each ${noun.one}${view === 'day' && !within ? ` of the last ${DAILY_DAYS} days` : ''}${within ? ' in the dates picked' : ''}${view === 'week' ? ' (weeks start on Monday)' : ''}. Point at a bar to see its total and number of orders.`}
        >
          {periods.length ? (
            <ColumnChart
              data={periods.map((m) => ({ key: m.key, label: tick(m.key), value: Math.round(m.sales * 100) / 100, detail: `${m.orders} orders` }))}
              valueLabel="Sales"
              color={SERIES.revenue}
            />
          ) : (
            <Empty>{within ? 'No orders in these dates.' : 'No orders yet.'}</Empty>
          )}
        </Panel>
        <Panel
          title="New customers by month"
          meta="last 24 months · all Shopify customers"
          tone="info"
          bodyClassName="pt-2"
          help="How many new customers were added to Shopify each month, for the last 24 months. Point at a bar to see how many of them have bought something."
        >
          <ColumnChart
            data={insights.acquisition.map((m) => ({ key: m.key, label: monthLabel(m.key), value: m.customers, detail: `${m.buyers} have purchased` }))}
            valueLabel="New customers"
            format="int"
            color={SERIES.volume}
          />
        </Panel>
      </div>

      <Panel
        title={`${noun.title} breakdown`}
        meta={view === 'day' ? `${chartMeta}, newest first` : within ? dates! : undefined}
        className="mt-2"
        help={{
          what: `One row for each ${noun.one}, newest first.${view === 'week' ? ' Weeks start on Monday.' : ''}`,
          points: [
            `The current ${noun.one} says “${view === 'day' ? 'so far' : 'to date'}”, because it is not over yet.`,
            ...(view === 'day'
              ? []
              : [
                  within
                    ? `The first and last ${noun.one} may say “from” or “to” a date, because the dates picked start or end partway through it. Only the orders inside the dates count.`
                    : `The first ${noun.one} may say “from” a date, because our order history starts partway through it.`,
                ]),
            'Customers: how many different customers ordered. Units: how many items were sold, minus refunded ones.',
          ],
        }}
      >
        <Table>
          <THead>
            <Th>{view === 'day' ? 'Day' : view === 'week' ? 'Week' : 'Month'}</Th>
            <Th align="right">Orders</Th>
            <Th align="right">Sales</Th>
            <Th align="right" className="hidden @sm:table-cell" help="The average order: sales divided by the number of orders.">
              Avg. order
            </Th>
            <Th align="right" className="hidden @xl:table-cell">Units</Th>
            <Th align="right" className="hidden @2xl:table-cell">Customers</Th>
            <Th align="right" className="hidden @3xl:table-cell" help="Money taken off the price of these orders by discounts. It is already taken off Sales.">
              Discounts
            </Th>
            <Th
              align="right"
              className="hidden @3xl:table-cell"
              help="Money we gave back on orders placed in this period. It counts on the order’s date, not the refund’s date, and is already taken off Sales."
            >
              Refunds
            </Th>
          </THead>
          <TBody>
            {[...periods].reverse().map((m) => (
              <Tr key={m.key}>
                <Td className="font-medium text-adm-ink">
                  {label(m.key)}
                  {partial(m.key) && <span className="block text-[11px] font-normal text-adm-faint @sm:ml-1.5 @sm:inline">{partial(m.key)}</span>}
                </Td>
                <Td align="right">{num(m.orders)}</Td>
                <Td align="right" className="font-semibold text-adm-ink">
                  {money0(m.sales)}
                </Td>
                <Td align="right" className="hidden @sm:table-cell">
                  {money0(m.aov)}
                </Td>
                <Td align="right" muted className="hidden @xl:table-cell">
                  {num(m.units)}
                </Td>
                <Td align="right" muted className="hidden @2xl:table-cell">
                  {num(m.buyers)}
                </Td>
                <Td align="right" muted className="hidden @3xl:table-cell">
                  {money0(m.discounts)}
                </Td>
                <Td align="right" muted className="hidden @3xl:table-cell">
                  {money0(m.refunds)}
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      </Panel>

      <div className="mt-2 grid items-start gap-2 lg:grid-cols-2 xl:grid-cols-3">
        <Panel
          title="Customers by year joined"
          meta="lifetime spend of each cohort"
          help={{
            what: 'Customers grouped by the year they were added to Shopify.',
            points: ['Bought: how many of them have ordered at least once.', 'Lifetime spend: everything that group has spent with us, all time.'],
          }}
        >
          <Table>
            <THead>
              <Th>Year</Th>
              <Th align="right">Customers</Th>
              <Th align="right" className="hidden @sm:table-cell">Bought</Th>
              <Th align="right">Lifetime spend</Th>
            </THead>
            <TBody>
              {[...insights.years].reverse().map((y) => (
                <Tr key={y.key}>
                  <Td className="font-medium text-adm-ink">{y.key}</Td>
                  <Td align="right">{num(y.customers)}</Td>
                  <Td align="right" muted className="hidden @sm:table-cell">
                    {num(y.buyers)}
                  </Td>
                  <Td align="right" className="font-semibold text-adm-ink">
                    {money0(y.spent)}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </Panel>
        <Panel
          title="Lifetime value spread"
          meta="purchasing customers"
          help="Customers who have bought, grouped by how much each one has spent with us in total. The number on the right is how many customers. The small dollar amount is what they spent together."
        >
          <BarList rows={insights.ltv.map((b) => ({ key: b.key, label: b.label, value: b.customers, meta: money0(b.spent) }))} format="int" color={SERIES.volume} />
        </Panel>
        <Panel
          title="Top states"
          meta="by customer lifetime spend"
          className="lg:col-span-2 xl:col-span-1"
          help="The states in our customers’ addresses, ranked by how much those customers have spent with us in total. Only customers who have bought are counted."
        >
          <BarList rows={insights.states.map((s) => ({ key: s.key, label: s.label, value: s.spent, meta: `${num(s.customers)} customer${s.customers === 1 ? '' : 's'}` }))} limit={8} />
        </Panel>
      </div>

      <Panel
        title="Top customers of all time"
        className="mt-2"
        tone="dealers"
        help={{
          what: 'The 10 customers who have spent the most with us, all time, as Shopify counts it. Click a name to open the customer.',
          points: [
            'Dealer (gold): the customer is tagged Dealer, Pro or Professional in Shopify.',
            'Commercial: the customer has a tag with commercial, fleet, facility or shop in it. Everyone else is Retail.',
          ],
        }}
      >
        <Table>
          <THead>
            <Th>Customer</Th>
            <Th className="hidden @2xl:table-cell">Location</Th>
            <Th className="hidden @xl:table-cell">Type</Th>
            <Th align="right" className="hidden @sm:table-cell">
              Orders
            </Th>
            <Th align="right">Lifetime spend</Th>
          </THead>
          <TBody>
            {insights.top.map((c) => (
              <Tr key={c.shopify_id}>
                <Td className="max-w-[8rem] @md:max-w-[14rem]">
                  <CellLink href={`/portal/admin/customers/${legacyId(c.shopify_id)}/`} className="block truncate">
                    {customerName(c)}
                  </CellLink>
                  {c.company && <span className="block truncate text-[11px] text-adm-muted">{c.company}</span>}
                </Td>
                <Td muted className="hidden @2xl:table-cell">
                  {[c.city, c.province].filter(Boolean).join(', ') || '—'}
                </Td>
                <Td className="hidden @xl:table-cell">{c.is_dealer ? <Badge tone="gold">Dealer</Badge> : c.is_commercial ? <Badge tone="info">Commercial</Badge> : <span className="text-adm-faint">Retail</span>}</Td>
                <Td align="right" className="hidden @sm:table-cell">
                  {num(c.number_of_orders)}
                </Td>
                <Td align="right" className="font-semibold text-adm-ink">
                  {money0(c.amount_spent)}
                  <span className="block text-[11px] font-normal text-adm-muted @sm:hidden">
                    {num(c.number_of_orders)} order{c.number_of_orders === 1 ? '' : 's'}
                  </span>
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      </Panel>
    </>
  )
}
