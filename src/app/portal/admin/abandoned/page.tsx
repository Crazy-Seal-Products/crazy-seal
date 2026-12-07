import type { Metadata } from 'next'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { getAbandonedCheckouts } from '@/lib/portal/admin/catalog'
import { dateShort, dateTime, money, money0, num } from '@/lib/portal/admin/format'
import { CellLink, Empty, PageHeader, Panel, Stat, StatGrid, Table, TBody, Td, Th, THead, Tr } from '@/components/portal/admin/ui'

export const metadata: Metadata = { title: 'Abandoned carts' }

export default async function AdminAbandonedPage() {
  await requirePortalAdmin('abandoned')
  const { count, rows, last30 } = await getAbandonedCheckouts()
  const value = rows.reduce((n, r) => n + Number(r.totalPriceSet.shopMoney.amount), 0)
  const known = rows.filter((r) => r.customer?.defaultEmailAddress?.emailAddress)

  return (
    <>
      <PageHeader
        title="Abandoned carts"
        description="Checkouts started on buy.crazyseal.com that never became an order. Live from Shopify."
        help={{
          what: 'Shoppers who started to pay on our online store but did not finish. They might still buy if we reach out.',
          points: [
            'This list comes straight from Shopify (the system that runs our online store). It shows the newest 100.',
            'Click a name to open that customer. “Guest” means we have no customer record for them.',
            'Open cart opens their checkout in a new tab, with their items still in it.',
          ],
        }}
      >
        <StatGrid count={4}>
          <Stat
            label="Abandoned checkouts"
            value={num(count)}
            sub="Shopify keeps recent ones"
            tone="info"
            help="How many unfinished checkouts (payment pages) Shopify has on record. Shopify only keeps recent ones."
          />
          <Stat
            label="Value of listed carts"
            value={money0(value)}
            sub={`${rows.length} shown`}
            help="The cart totals of the checkouts listed below, added up. The list shows the newest 100 at most."
          />
          <Stat
            label="Last 30 days"
            value={num(last30.length)}
            sub={money0(last30.reduce((n, r) => n + Number(r.totalPriceSet.shopMoney.amount), 0))}
            help="How many of the listed checkouts were started in the last 30 days. The small number is their total value."
          />
          <Stat
            label="With a known customer"
            value={num(known.length)}
            sub="can be followed up"
            tone="dealers"
            help="Listed checkouts from a customer whose email we have, so we can contact them."
          />
        </StatGrid>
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
          <Empty>No abandoned checkouts.</Empty>
        )}
      </Panel>
    </>
  )
}
