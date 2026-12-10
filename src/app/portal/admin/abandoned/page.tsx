import type { Metadata } from 'next'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { ABANDONED_PAGES, getAbandonedCheckouts } from '@/lib/portal/admin/catalog'
import { dateShort, dateTime, dayKey, money, money0, num } from '@/lib/portal/admin/format'
import { type SearchParams } from '@/lib/portal/admin/params'
import { datesLabel, parsePeriod, periodLabel, windowFor } from '@/lib/portal/admin/ranges'
import { RangeControl } from '@/components/portal/admin/RangeControl'
import { CellLink, Empty, PageHeader, Panel, Stat, StatGrid, Table, TBody, Td, Th, THead, Toolbar, Tr } from '@/components/portal/admin/ui'

export const metadata: Metadata = { title: 'Abandoned carts' }

const BASE = '/portal/admin/abandoned/'

export default async function AdminAbandonedPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePortalAdmin('abandoned')
  const sp = await searchParams
  const today = dayKey(new Date())
  // Month to date, like every other page. Shopify only keeps recent checkouts, so there's no first day for
  // range=all to start from: it opens Month to date too.
  const asked = parsePeriod(sp, { today })
  const period = asked.sinceStart ? parsePeriod({}, { today }) : asked
  const w = windowFor(period, { today })
  const { count, rows, capped } = await getAbandonedCheckouts(w)
  const value = rows.reduce((n, r) => n + Number(r.totalPriceSet.shopMoney.amount), 0)
  const known = rows.filter((r) => r.customer?.defaultEmailAddress?.emailAddress)
  const dates = datesLabel(w.from, w.to, today)
  const most = ABANDONED_PAGES * 100

  return (
    <>
      <PageHeader
        title="Abandoned carts"
        description={`${period.key === 'custom' ? '' : `${periodLabel(period.key, w, today)} · `}${dates} · checkouts started on buy.crazyseal.com that never became an order. Live from Shopify.`}
        help={{
          what: 'Shoppers who started to pay on our online store but did not finish. They might still buy if we reach out.',
          points: [
            `This list comes straight from Shopify (the system that runs our online store). It shows the checkouts started on the dates picked, newest first, up to ${most}.`,
            'The dates start on Month to date: from the 1st of this month. Pick Today, Year to date (from January 1), or Custom for any dates. Shopify only keeps recent checkouts, so older dates may be empty.',
            'Click a name to open that customer. “Guest” means we have no customer record for them.',
            'Open cart opens their checkout in a new tab, with their items still in it.',
          ],
        }}
      >
        <StatGrid count={4}>
          <Stat
            label="Started"
            value={capped ? `${num(rows.length)}+` : num(rows.length)}
            sub={capped ? `the newest ${num(most)} shown` : 'in these dates'}
            help={`Unfinished checkouts started on the dates picked.${capped ? ` There were more than ${num(most)}, so only the newest ${num(most)} are listed and counted.` : ''}`}
          />
          <Stat
            label="Value of these carts"
            value={money0(value)}
            sub={`${num(rows.length)} listed`}
            help="The cart totals of the checkouts listed below, added up."
          />
          <Stat
            label="With a known customer"
            value={num(known.length)}
            sub="can be followed up"
            tone="dealers"
            help="Listed checkouts from a customer whose email we have, so we can contact them."
          />
          <Stat
            label="Kept by Shopify"
            value={num(count)}
            sub="every date"
            tone="info"
            help="How many unfinished checkouts (payment pages) Shopify has on record, whatever the dates picked. Shopify only keeps recent ones."
          />
        </StatGrid>
        <Toolbar>
          <RangeControl value={period.key} window={w} today={today} base={BASE} params={{}} />
        </Toolbar>
      </PageHeader>

      <Panel>
        {rows.length ? (
          <Table>
            <THead>
              <Th className="hidden @sm:table-cell">Started</Th>
              <Th>Customer</Th>
              <Th className="hidden @2xl:table-cell">Location</Th>
              <Th className="hidden @5xl:table-cell">Cart</Th>
              <Th align="right">Value</Th>
              <Th
                className="hidden @xl:table-cell"
                help="A link back to the shopper’s checkout, with their cart still in it. You can send it to them so they can finish paying."
              >
                Recovery link
              </Th>
            </THead>
            <TBody>
              {rows.map((r) => {
                const email = r.customer?.defaultEmailAddress?.emailAddress
                return (
                  <Tr key={r.id}>
                    <Td muted title={dateTime(r.createdAt)} className="hidden @sm:table-cell">
                      {dateShort(r.createdAt)}
                    </Td>
                    <Td className="max-w-[9rem] @md:max-w-[11rem] @3xl:max-w-[14rem]">
                      {r.customer ? (
                        <CellLink href={`/portal/admin/customers/${r.customer.legacyResourceId}/`} className="block truncate">
                          {r.customer.displayName ?? email}
                        </CellLink>
                      ) : (
                        <span className="text-adm-faint">Guest</span>
                      )}
                      {email && <span className="block truncate text-[11px] text-adm-muted">{email}</span>}
                      <span className="block text-[11px] text-adm-muted @sm:hidden">{dateShort(r.createdAt)}</span>
                    </Td>
                    <Td muted className="hidden max-w-[10rem] truncate @2xl:table-cell">
                      {[r.billingAddress?.city, r.billingAddress?.provinceCode].filter(Boolean).join(', ') || '—'}
                    </Td>
                    <Td muted className="hidden max-w-[14rem] truncate @5xl:table-cell @6xl:max-w-[22rem]">
                      {r.lineItems.nodes
                        .map((li) => `${li.quantity}× ${li.title}${li.variantTitle && li.variantTitle !== 'Default Title' ? ` (${li.variantTitle})` : ''}`)
                        .join(', ')}
                    </Td>
                    <Td align="right" className="font-semibold text-adm-ink">
                      {money(Number(r.totalPriceSet.shopMoney.amount))}
                      {r.abandonedCheckoutUrl && (
                        <a
                          href={r.abandonedCheckoutUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block text-[11.5px] font-medium text-adm-blue-bright hover:underline @xl:hidden"
                        >
                          Open cart
                        </a>
                      )}
                    </Td>
                    <Td className="hidden @xl:table-cell">
                      {r.abandonedCheckoutUrl ? (
                        <a href={r.abandonedCheckoutUrl} target="_blank" rel="noopener noreferrer" className="text-[12px] font-medium text-adm-blue-bright hover:underline">
                          Open cart
                        </a>
                      ) : (
                        '—'
                      )}
                    </Td>
                  </Tr>
                )
              })}
            </TBody>
          </Table>
        ) : (
          <Empty>No abandoned checkouts in these dates.</Empty>
        )}
      </Panel>
    </>
  )
}
