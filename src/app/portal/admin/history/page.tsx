import type { Metadata } from 'next'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { customerName, getCoverage, getCustomerInsights, getHistory, type HistoryBucket } from '@/lib/portal/admin/sales'
import { bucketKey, datesLabel, daysBetween, parsePeriod, periodLabel, periodParams, shiftDay, windowFor } from '@/lib/portal/admin/ranges'
import { dateLong, dayKey, dayLabel, legacyId, money0, monthLabel, num, pct, weekdayLabel } from '@/lib/portal/admin/format'
import { one, type SearchParams } from '@/lib/portal/admin/params'
import { RangeControl } from '@/components/portal/admin/RangeControl'
import { ChartColumn, Trophy, Users } from 'lucide-react'
import { Badge, CellLink, Empty, InfoTip, PageHeader, Segmented, Table, TBody, Td, Th, THead, Tr } from '@/components/portal/admin/ui'
import { BoxColumns, BoxSection, PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelHeading, PanelNote, PanelStat } from '@/components/portal/admin/PagePanel'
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

/** Daily shows at most this many days (the latest ones). */
const MAX_DAILY_DAYS = 366

/** The view that suits the dates, until one is picked: days for a month or less, weeks up to about four months, then months. */
function viewFor(days: number): HistoryBucket {
  return days <= 31 ? 'day' : days <= 124 ? 'week' : 'month'
}

const NOUN: Record<HistoryBucket, { one: string; title: string }> = {
  day: { one: 'day', title: 'Daily' },
  week: { one: 'week', title: 'Weekly' },
  month: { one: 'month', title: 'Monthly' },
}

export default async function AdminHistoryPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePortalAdmin('history')
  const sp = await searchParams
  const today = dayKey(new Date())
  // Month to date, like every other page; Year to date or Custom compare months with each other.
  const period = parsePeriod(sp, { today })
  const coverage = await getCoverage()
  const firstDay = coverage.first ? dayKey(coverage.first) : null
  // The dates picked, never before the history starts.
  const picked = windowFor(period, { today, firstDay })
  const within = firstDay && picked.from < firstDay ? { ...picked, from: firstDay > picked.to ? picked.to : firstDay } : picked
  // Daily, Weekly or Monthly as picked, or else what suits the dates (a picked view stays when the dates change).
  const asked = VIEWS.find((v) => v.key === one(sp.view))?.key
  const view: HistoryBucket = asked ?? viewFor(daysBetween(within.from, within.to) + 1)
  const [all, insights] = await Promise.all([getHistory(view, within), getCustomerInsights()])
  const periods = view === 'day' ? all.slice(-MAX_DAILY_DAYS) : all
  const keyOf = (day: string) => (view === 'month' ? day.slice(0, 7) : bucketKey(day, view))
  const current = keyOf(today)
  const first = keyOf(within.from)
  const startsMidway = view === 'month' ? !within.from.endsWith('-01') : view === 'week' && first !== within.from
  // The last week or month of picked dates that end before it does.
  const endsMidway = within.to < today && view !== 'day' && keyOf(shiftDay(within.to, 1)) === keyOf(within.to)
  const partial = (key: string) =>
    key === current && within.to >= today
      ? view === 'day'
        ? 'so far'
        : 'to date'
      : key === first && startsMidway
        ? `from ${dayLabel(within.from)}`
        : endsMidway && key === keyOf(within.to)
          ? `to ${dayLabel(within.to)}`
          : null
  const dates = datesLabel(within.from, within.to, today)
  const capped = view === 'day' && all.length > periods.length
  const params = { view: asked }
  const rangeParams = periodParams(period, picked)
  const label = (key: string) => (view === 'day' ? weekdayLabel(key) : view === 'week' ? `Week of ${dayLabel(key)}` : monthLabel(key))
  const tick = (key: string) => (view === 'day' ? dayLabel(key) : view === 'week' ? `Wk ${dayLabel(key)}` : monthLabel(key))
  const best = [...all].sort((a, b) => b.sales - a.sales)[0]
  const sales = all.reduce((n, m) => n + m.sales, 0)
  const orders = all.reduce((n, m) => n + m.orders, 0)
  // The calendar months the dates touch (a week is keyed by its Monday, which can fall in the month before).
  const months = (Number(within.to.slice(0, 4)) - Number(within.from.slice(0, 4))) * 12 + Number(within.to.slice(5, 7)) - Number(within.from.slice(5, 7)) + 1
  const noun = NOUN[view]
  const since = dateLong(coverage.first)
  const chartMeta = capped ? `${dates}, latest ${MAX_DAILY_DAYS} days` : dates

  return (
    <>
      <PageHeader
        title="Sales history"
        help={{
          what: 'Our sales over time, by day, week or month, so you can compare one time with another.',
          points: [
            `Now showing: ${period.key === 'custom' ? '' : `${periodLabel(period.key, within, today)}, `}${dates}, orders by ${noun.one}, plus all-time customer value straight from Shopify (back to 2019).`,
            'The page starts on Month to date: from the 1st of this month. Pick Today, Year to date (from January 1), or Custom for any dates you like, back to the start of our order history.',
            'Daily, Weekly or Monthly, at the top of the Sales tab, splits the dates into days, weeks or months. Until you pick one, it follows the dates: days for a month or less, weeks up to about four months, months for longer.',
            'The dates change the order numbers, the sales chart and the breakdown table. The customer numbers stay all-time.',
            'Sales are order totals after refunds, with tax and shipping. Cancelled and test orders are not counted.',
            `Order numbers come from our order history, which starts on ${since}.`,
            'Customer numbers come straight from Shopify (the system that runs our online store), so they go back further.',
            'The tabs switch between Sales, Customers and Top customers. The summary numbers are in the panel on the right (the Summary button on smaller screens).',
          ],
        }}
        actions={<RangeControl value={period.key} window={within} today={today} min={firstDay} base={BASE} params={params} />}
      />

      <PagePanel
        title="Sales history"
        help={{
          what: 'The headline numbers for this page.',
          points: ['These dates: they follow the dates at the top of the page.', 'All time: every customer in Shopify, back to 2019. The dates don’t change them.'],
        }}
      >
        <PanelHeading>These dates</PanelHeading>
        <PanelStat
          hero
          label="Orders in these dates"
          value={num(orders)}
          sub={`${money0(sales)} · ${months} month${months === 1 ? '' : 's'}`}
          help={`All orders placed from ${dateLong(`${within.from}T12:00:00Z`)} to ${dateLong(`${within.to}T12:00:00Z`)}. Cancelled and test orders are not counted. Underneath: their total sales and how many calendar months the dates touch.`}
        />
        <PanelStat
          label={`Best ${noun.one}`}
          value={best?.sales ? label(best.key) : '—'}
          sub={best?.sales ? money0(best.sales) : undefined}
          help={`The ${noun.one} with the highest sales in the dates picked. Underneath: its sales.`}
        />
        <PanelStat
          label="Avg. order (these dates)"
          value={money0(orders ? sales / orders : 0)}
          help="The average order: total sales divided by the number of orders, in the dates picked."
        />
        <PanelHeading>All time</PanelHeading>
        <PanelStat
          label="All-time customer sales"
          value={money0(insights.lifetime)}
          sub={`${num(insights.buyers)} purchasing customers`}
          help="Everything our customers have ever spent with us, as Shopify counts it. It goes back further than our order history."
        />
        <PanelStat
          label="Avg. lifetime value"
          value={money0(insights.avgLtv)}
          sub="per purchasing customer"
          help="What one customer spends with us in total, on average. All-time customer sales divided by the customers who have bought."
        />
        <PanelStat
          label="Repeat rate"
          value={pct(insights.repeatRate)}
          sub={`${num(insights.repeat)} repeat buyers`}
          help="Of the customers who have bought from us, the share who ordered more than once."
        />
        <PanelNote>Order numbers come from our order history, which starts on {since}. Customer numbers come straight from Shopify.</PanelNote>
      </PagePanel>

      <PageBox
        tabsLabel="Sales history views"
        views={[
          {
            id: 'sales',
            label: 'Sales',
            icon: <ChartColumn />,
            title: `Sales by ${noun.one}`,
            meta: `${period.key === 'custom' ? '' : `${periodLabel(period.key, within, today)} · `}${chartMeta}`,
            help: `Our sales for each ${noun.one} in the dates picked${view === 'week' ? ' (weeks start on Monday)' : ''}. Point at a bar to see its total and number of orders.`,
            content: (
              <>
                <div className="flex flex-wrap items-center gap-1 border-b border-adm-line bg-adm-head px-4 py-2.5 @lg:px-6">
                  <Segmented options={VIEWS} value={view} param="view" base={BASE} params={rangeParams} />
                  <InfoTip
                    label="Daily, Weekly or Monthly"
                    help="Splits the dates into days, weeks or months, for the chart and the table. Until you pick one, it follows the dates: days for a month or less, weeks up to about four months, months for longer."
                  />
                </div>
                <BoxSection className="border-t-0">
                  {periods.length ? (
                    <ColumnChart
                      data={periods.map((m) => ({ key: m.key, label: tick(m.key), value: Math.round(m.sales * 100) / 100, detail: `${m.orders} orders` }))}
                      valueLabel="Sales"
                      color={SERIES.revenue}
                    />
                  ) : (
                    <Empty>No orders in these dates.</Empty>
                  )}
                </BoxSection>
                <BoxSection
                  flush
                  title={`${noun.title} breakdown`}
                  meta="newest first"
                  help={{
                    what: `One row for each ${noun.one}, newest first.${view === 'week' ? ' Weeks start on Monday.' : ''}`,
                    points: [
                      `The current ${noun.one} says “${view === 'day' ? 'so far' : 'to date'}”, because it is not over yet.`,
                      ...(view === 'day'
                        ? []
                        : [
                            `The first and last ${noun.one} may say “from” or “to” a date, because the dates picked (or our order history) start or end partway through it. Only the orders inside the dates count.`,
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
                </BoxSection>
              </>
            ),
          },
          {
            id: 'customers',
            label: 'Customers',
            icon: <Users />,
            title: 'Customers',
            meta: 'All time · straight from Shopify',
            help: {
              what: 'All-time numbers about our customers, straight from Shopify (back to 2019). The dates at the top don’t change them.',
              points: [
                'New customers by month: how many joined each month, for the last 24 months.',
                'By year joined, lifetime value spread and top states: what our customers have spent with us, all time.',
              ],
            },
            content: (
              <>
                <BoxSection
                  title="New customers by month"
                  meta="last 24 months · all Shopify customers"
                  help="How many new customers were added to Shopify each month, for the last 24 months. Point at a bar to see how many of them have bought something."
                >
                  <ColumnChart
                    data={insights.acquisition.map((m) => ({ key: m.key, label: monthLabel(m.key), value: m.customers, detail: `${m.buyers} have purchased` }))}
                    valueLabel="New customers"
                    format="int"
                    color={SERIES.volume}
                  />
                </BoxSection>
                <BoxSection
                  flush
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
                </BoxSection>
                <BoxColumns>
                  <BoxSection
                    flush
                    title="Lifetime value spread"
                    meta="purchasing customers"
                    help="Customers who have bought, grouped by how much each one has spent with us in total. The number on the right is how many customers. The small dollar amount is what they spent together."
                  >
                    <BarList rows={insights.ltv.map((b) => ({ key: b.key, label: b.label, value: b.customers, meta: money0(b.spent) }))} format="int" color={SERIES.volume} />
                  </BoxSection>
                  <BoxSection
                    flush
                    title="Top states"
                    meta="by customer lifetime spend"
                    help="The states in our customers’ addresses, ranked by how much those customers have spent with us in total. Only customers who have bought are counted."
                  >
                    <BarList rows={insights.states.map((s) => ({ key: s.key, label: s.label, value: s.spent, meta: `${num(s.customers)} customer${s.customers === 1 ? '' : 's'}` }))} limit={8} />
                  </BoxSection>
                </BoxColumns>
              </>
            ),
          },
          {
            id: 'top-customers',
            label: 'Top customers',
            icon: <Trophy />,
            title: 'Top customers of all time',
            meta: `The ${insights.top.length} biggest spenders, as Shopify counts them`,
            help: {
              what: 'The 10 customers who have spent the most with us, all time, as Shopify counts it. Click a name to open the customer.',
              points: [
                'Dealer (gold): the customer is tagged Dealer, Pro or Professional in Shopify.',
                'Commercial: the customer has a tag with commercial, fleet, facility or shop in it. Everyone else is Retail.',
              ],
            },
            content: (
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
            ),
          },
        ]}
      />
    </>
  )
}
