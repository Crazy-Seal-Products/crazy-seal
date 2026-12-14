import type { Metadata } from 'next'
import { ShoppingCart } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { ABANDONED_PAGES, getAbandonedCheckouts } from '@/lib/portal/admin/catalog'
import { dateShort, dateTime, dayKey, money, money0, num } from '@/lib/portal/admin/format'
import { type SearchParams } from '@/lib/portal/admin/params'
import { datesLabel, parsePeriod, periodLabel, windowFor } from '@/lib/portal/admin/ranges'
import { RangeControl } from '@/components/portal/admin/RangeControl'
import { PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelNote, PanelStat } from '@/components/portal/admin/PagePanel'
import { CellLink, Empty, PageHeader, Table, TBody, Td, Th, THead, Tr } from '@/components/portal/admin/ui'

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
  const when = `${period.key === 'custom' ? '' : `${periodLabel(period.key, w, today)} · `}${dates}`
  const most = ABANDONED_PAGES * 100

  return (
    <>
      <PageHeader
        title="Abandoned carts"
        help={{
          what: 'Shoppers who started to pay on our online store (buy.crazyseal.com) but did not finish: checkouts that never became an order. They might still buy if we reach out.',
          points: [
            `This list comes live from Shopify (the system that runs our online store). It shows the checkouts started on the dates picked, newest first, up to ${most}.`,
            'The dates start on Month to date: from the 1st of this month. Pick Today, Year to date (from January 1), or Custom for any dates. Shopify only keeps recent checkouts, so older dates may be empty.',
            'Click a name to open that customer. “Guest” means we have no customer record for them.',
            'Open cart opens their checkout in a new tab, with their items still in it.',
          ],
        }}
        actions={<RangeControl value={period.key} window={w} today={today} base={BASE} params={{}} />}
      />

      <PagePanel
        title="Abandoned carts"
        help={{
          what: 'The unfinished checkouts started on the dates picked at the top, in numbers.',
          points: ['Kept by Shopify is the exception: it counts every date Shopify still has.'],
        }}
      >
        <PanelStat
          hero
          label="Value of these carts"
          value={money0(value)}
          sub={`${num(rows.length)} listed`}
          help="The cart totals of the checkouts in the list, added up."
        />
        <PanelStat
          label="Started"
          value={capped ? `${num(rows.length)}+` : num(rows.length)}
          sub={capped ? `The newest ${num(most)} shown` : 'In these dates'}
          help={`Unfinished checkouts started on the dates picked.${capped ? ` There were more than ${num(most)}, so only the newest ${num(most)} are listed and counted.` : ''}`}
        />
        <PanelStat
          label="With a known customer"
          value={num(known.length)}
          sub="Can be followed up"
          help="Listed checkouts from a customer whose email we have, so we can contact them."
        />
        <PanelStat
          label="Kept by Shopify"
          value={num(count)}
          sub="Every date"
          help="How many unfinished checkouts (payment pages) Shopify has on record, whatever the dates picked. Shopify only keeps recent ones."
        />
        <PanelNote>{when}. Checkouts started on buy.crazyseal.com that never became an order, live from Shopify.</PanelNote>
      </PagePanel>

      <PageBox
        icon={<ShoppingCart />}
        title="Unfinished checkouts"
        help={{
          what: 'Checkouts started on the dates picked that never became an order, newest first.',
          points: [
            'Click a name to open that customer. “Guest” means we have no customer record for them.',
            'Open cart opens their checkout in a new tab, with their items still in it.',
          ],
        }}
        helpLabel="the abandoned checkouts"
        meta={`${when} · ${capped ? `the newest ${num(rows.length)}` : `${num(rows.length)} checkout${rows.length === 1 ? '' : 's'}`} · ${money0(value)}`}
      >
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
      </PageBox>
    </>
  )
}
