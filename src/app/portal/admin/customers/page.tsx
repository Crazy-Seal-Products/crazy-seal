import type { Metadata } from 'next'
import { Users } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import {
  CUSTOMER_SEGMENTS,
  CUSTOMER_SORTS,
  customerName,
  getCustomerInsights,
  getCustomersPage,
  type CustomerSegment,
} from '@/lib/portal/admin/sales'
import { dateShort, dayKey, legacyId, money, money0, num, pct } from '@/lib/portal/admin/format'
import { one, pageNum, pick, type SearchParams } from '@/lib/portal/admin/params'
import { datesLabel, parsePeriod, periodParams } from '@/lib/portal/admin/ranges'
import { RangeControl } from '@/components/portal/admin/RangeControl'
import { PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelGrid, PanelNote, PanelStat } from '@/components/portal/admin/PagePanel'
import {
  Badge,
  CellLink,
  Empty,
  hrefWith,
  InfoTip,
  PageHeader,
  Pagination,
  SearchBox,
  Segmented,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
} from '@/components/portal/admin/ui'

export const metadata: Metadata = { title: 'Customers' }

const BASE = '/portal/admin/customers/'
/** The title bar's words for each tab. */
const SEGMENT_TITLE: Record<CustomerSegment, string> = {
  all: 'All customers',
  buyers: 'Customers who purchased',
  repeat: 'Repeat buyers',
  dealers: 'Dealers',
  commercial: 'Commercial customers',
  subscribed: 'Email subscribers',
  new: 'New customers',
}

export default async function AdminCustomersPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePortalAdmin('customers')
  const sp = await searchParams
  const q = one(sp.q)
  const segment = pick(sp.segment, CUSTOMER_SEGMENTS, 'all')
  const sort = pick(sp.sort, CUSTOMER_SORTS, 'spent')
  const today = dayKey(new Date())
  // The New tab: customers who joined on these dates, Month to date until others are picked. The other tabs list everyone.
  const period = parsePeriod(sp, { today })
  const [data, insights] = await Promise.all([getCustomersPage({ q, segment, sort, page: pageNum(sp.page), period }), getCustomerInsights()])
  const isNew = segment === 'new'
  // Month to date is the default, so the links leave it off.
  const dates = period.key === 'mtd' ? {} : periodParams(period, data.joined)
  const params = { q, segment: segment === 'all' ? undefined : segment, sort: sort === 'spent' ? undefined : sort, ...dates }
  const tab = (key: CustomerSegment) => hrefWith(BASE, params, { segment: key === 'all' ? undefined : key, page: undefined })

  return (
    <>
      <PageHeader
        title="Customers"
        help={{
          what: 'Everyone on our customer list in Shopify (the system that runs our online store), with lifetime spend and order counts straight from Shopify. Click a name to see their orders and details.',
          points: [
            'The list has people who bought from us, made a store account, or signed up for our emails.',
            'Orders and spending come from Shopify and count all time, even before our own order history starts.',
            'Use the tabs to see one group, and the sort buttons to change the order of the list.',
            'On the New tab, the date bar at the top right picks when they joined. The other tabs always list everyone.',
          ],
        }}
        actions={
          isNew ? (
            <RangeControl
              value={period.key}
              window={data.joined}
              today={today}
              min={data.firstDay}
              base={BASE}
              params={params}
              help={{
                what: 'Pick when the New customers joined our customer list.',
                points: [
                  'Month to date: from the 1st of this month to today. Today and Year to date work the same way.',
                  'Custom: any dates you like. Pick them on the calendar, or type them, then press Apply.',
                  'The other tabs always list every customer.',
                ],
              }}
            />
          ) : undefined
        }
      />

      <PagePanel
        title="Customers"
        help={{
          what: 'Our whole customer list in numbers, all time.',
          points: [
            'These count every customer, whatever the tab, the search or the dates.',
            'Press Customers, Buyers, Repeat or Dealers to list them.',
          ],
        }}
      >
        <PanelStat
          hero
          label="Customers"
          value={num(insights.total)}
          sub={`${num(insights.subscribed)} email subscribers`}
          href={tab('all')}
          active={segment === 'all'}
          help="Everyone on our customer list, including people who never bought. The small number counts those who agreed to get our marketing emails."
        />
        <PanelGrid>
          <PanelStat
            compact
            label="Buyers"
            value={num(insights.buyers)}
            sub={pct(insights.buyers / Math.max(1, insights.total)) + ' of all customers'}
            href={tab('buyers')}
            active={segment === 'buyers'}
            help="Customers with at least one order, at any time."
          />
          <PanelStat
            compact
            label="Repeat"
            value={num(insights.repeat)}
            sub={`${pct(insights.repeatRate)} repeat rate`}
            href={tab('repeat')}
            active={segment === 'repeat'}
            help="Customers with two or more orders. The repeat rate is how many of our buyers came back, as a %."
          />
        </PanelGrid>
        <PanelStat
          label="Dealers"
          value={num(insights.dealers)}
          sub="Tagged in Shopify"
          href={tab('dealers')}
          active={segment === 'dealers'}
          help="Customers with a Dealer, Pro or Professional tag (label) in Shopify."
        />
        <PanelStat
          label="Lifetime sales"
          value={money0(insights.lifetime)}
          sub="All-time, from Shopify"
          help="Everything our customers have ever spent with us, added up from Shopify. It includes orders older than our own order history."
        />
        <PanelStat
          label="Avg. lifetime value"
          value={money0(insights.avgLtv)}
          sub="Per purchasing customer"
          help="Lifetime sales divided by the number of customers who bought. It is what one buying customer has spent, on average."
        />
        <PanelNote>Every Shopify customer, all time. The list’s tabs and search don’t change these numbers.</PanelNote>
      </PagePanel>

      <PageBox
        icon={<Users />}
        title={SEGMENT_TITLE[segment]}
        help={{
          what: 'Each tab shows one group of customers. The number is how many are in it.',
          points: [
            'Purchased: at least one order. Repeat: two or more orders.',
            'Dealers and Commercial: picked by the tags (labels) on the customer in Shopify.',
            'Email subscribers: agreed to get our marketing emails.',
            'New: joined our customer list on the dates picked. Open it to pick the dates: Month to date at first, or Today, Year to date or Custom.',
            'The list shows the customers that match your tab and search. The amount under the title adds up what they have spent, all time.',
          ],
        }}
        helpLabel="the customer tabs"
        meta={`${num(data.total)} customer${data.total === 1 ? '' : 's'}${isNew ? ` · joined ${datesLabel(data.joined.from, data.joined.to, today)}` : ''} · ${money0(data.spent)} lifetime spend${q ? ` · matching “${q}”` : ''}`}
        tabsLabel="Customer tabs"
        tabs={CUSTOMER_SEGMENTS.map((s) => ({ key: s.key, label: s.label, count: data.counts[s.key], href: tab(s.key) }))}
        value={segment}
        toolbar={
          <>
            <span className="flex min-w-0 max-w-full items-center gap-0.5">
              <Segmented options={CUSTOMER_SORTS} value={sort} param="sort" base={BASE} params={params} className="min-w-0" />
              <InfoTip
                label="the sort buttons"
                className="shrink-0"
                help={{
                  what: 'The order of the list.',
                  points: [
                    'Lifetime spend: who has spent the most first.',
                    'Orders: who has the most orders first.',
                    'Last order: who ordered most recently first.',
                    'Newest: who joined our customer list most recently first.',
                  ],
                }}
              />
            </span>
            <SearchBox base={BASE} params={params} value={q} placeholder="Name, email, phone, company, tag…" />
          </>
        }
      >
        {data.rows.length ? (
          <Table>
            <THead>
              <Th>Customer</Th>
              <Th className="hidden @2xl:table-cell">Location</Th>
              <Th align="right" className="hidden @xs:table-cell">
                Orders
              </Th>
              <Th align="right" help="Everything this customer has spent with us, all time, as Shopify counts it.">
                Spent
              </Th>
              <Th className="hidden @xl:table-cell">Last order</Th>
              <Th
                className="hidden @3xl:table-cell"
                help={{
                  what: 'What kind of customer this is, from their tags (labels) in Shopify.',
                  points: [
                    'Dealer: tagged Dealer, Pro or Professional.',
                    'Commercial: a business tag, like Commercial, Fleet or Facility.',
                    'Retail: everyone else.',
                  ],
                }}
              >
                Type
              </Th>
              <Th className="hidden @4xl:table-cell" help="“Subscribed” means they agreed to get our marketing emails.">
                Email
              </Th>
              <Th className="hidden @5xl:table-cell" help="When they first became a customer in Shopify.">
                Since
              </Th>
            </THead>
            <TBody>
              {data.rows.map((c) => (
                <Tr key={c.shopify_id}>
                  <Td className="max-w-[9rem] @md:max-w-[16rem]">
                    <CellLink href={`${BASE}${legacyId(c.shopify_id)}/`} className="block truncate">
                      {customerName(c)}
                    </CellLink>
                    <span className="block truncate text-[11px] text-adm-muted">{c.company ?? c.email ?? c.phone ?? ''}</span>
                  </Td>
                  <Td muted className="hidden @2xl:table-cell">
                    {[c.city, c.province].filter(Boolean).join(', ') || '—'}
                  </Td>
                  <Td align="right" className="hidden @xs:table-cell">
                    {num(c.number_of_orders)}
                  </Td>
                  <Td align="right" className="font-semibold text-adm-ink">
                    {money(c.amount_spent)}
                    <span className="block text-[11px] font-normal text-adm-muted @xs:hidden">
                      {num(c.number_of_orders)} order{c.number_of_orders === 1 ? '' : 's'}
                    </span>
                  </Td>
                  <Td muted className="hidden @xl:table-cell">
                    {dateShort(c.last_order_at)}
                  </Td>
                  <Td className="hidden @3xl:table-cell">
                    <span className="flex gap-1">
                      {c.is_dealer && <Badge tone="gold">Dealer</Badge>}
                      {c.is_commercial && <Badge tone="info">Commercial</Badge>}
                      {!c.is_dealer && !c.is_commercial && <span className="text-adm-faint">Retail</span>}
                    </span>
                  </Td>
                  <Td className="hidden @4xl:table-cell">
                    {c.email_marketing_state === 'SUBSCRIBED' ? <Badge tone="good">Subscribed</Badge> : <span className="text-adm-faint">—</span>}
                  </Td>
                  <Td muted className="hidden @5xl:table-cell">
                    {dateShort(c.shopify_created_at)}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        ) : (
          <Empty>No customers match.</Empty>
        )}
        <Pagination page={data.page} pages={data.pages} total={data.total} base={BASE} params={params} noun="customers" />
      </PageBox>
    </>
  )
}
