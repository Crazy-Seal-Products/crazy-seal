import type { Metadata } from 'next'
import { Search } from 'lucide-react'
import { getAdminSections, requirePortalAdmin } from '@/lib/portal/admin/auth'
import { customerName, getCustomersPage, getOrdersPage } from '@/lib/portal/admin/sales'
import { dateShort, legacyId, money, num } from '@/lib/portal/admin/format'
import { one, type SearchParams } from '@/lib/portal/admin/params'
import { Badge, CellLink, Empty, FinancialBadge, FulfillmentBadge, PageHeader, SearchBox, Table, TBody, Td, Th, THead, Tr } from '@/components/portal/admin/ui'
import { BoxColumns, BoxSection, PageBox } from '@/components/portal/admin/PageBox'

export const metadata: Metadata = { title: 'Search' }

export default async function AdminSearchPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePortalAdmin(['orders', 'customers'])
  const allowed = await getAdminSections()
  const q = one((await searchParams).q)
  // Each half only for a role that can open that section.
  const [orders, customers] = q
    ? await Promise.all([
        allowed.includes('orders') ? getOrdersPage({ q }) : null,
        allowed.includes('customers') ? getCustomersPage({ q, sort: 'spent' }) : null,
      ])
    : [null, null]

  const ordersPart = orders && (
    <BoxSection
      title="Orders"
      meta={`${num(orders.total)} found`}
      help="Orders that match your search, from all dates, newest first."
      actions={orders.total > 10 ? <CellLink href={`/portal/admin/orders/?q=${encodeURIComponent(q ?? '')}&range=all`} className="text-[11.5px] font-medium">See all</CellLink> : undefined}
      flush
    >
      {orders.rows.length ? (
        <Table>
          <THead>
            <Th>Order</Th>
            <Th>Customer</Th>
            <Th className="hidden @lg:table-cell">Payment</Th>
            <Th className="hidden @lg:table-cell">Fulfillment</Th>
            <Th align="right">Total</Th>
          </THead>
          <TBody>
            {orders.rows.slice(0, 10).map((o) => (
              <Tr key={o.shopify_id}>
                <Td>
                  <CellLink href={`/portal/admin/orders/${legacyId(o.shopify_id)}/`}>{o.name}</CellLink>
                  <span className="ml-1.5 hidden text-[11px] text-adm-faint @xs:inline">{dateShort(o.shopify_created_at)}</span>
                </Td>
                <Td className="max-w-[6rem] truncate @xs:max-w-[7rem] @xl:max-w-[11rem]">
                  {o.customer_display_name ?? o.email ?? '—'}
                  <span className="mt-0.5 flex flex-wrap gap-1 @lg:hidden">
                    <FinancialBadge status={o.financial_status} />
                    <FulfillmentBadge status={o.fulfillment_status} cancelled={Boolean(o.cancelled_at)} />
                  </span>
                </Td>
                <Td className="hidden @lg:table-cell">
                  <FinancialBadge status={o.financial_status} />
                </Td>
                <Td className="hidden @lg:table-cell">
                  <FulfillmentBadge status={o.fulfillment_status} cancelled={Boolean(o.cancelled_at)} />
                </Td>
                <Td align="right" className="font-semibold text-adm-ink">
                  {money(o.current_total_price ?? o.total_price)}
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      ) : (
        <Empty>No orders match.</Empty>
      )}
    </BoxSection>
  )
  const customersPart = customers && (
    <BoxSection
      title="Customers"
      meta={`${num(customers.total)} found`}
      help="Customers that match your search. The biggest spenders come first."
      actions={customers.total > 10 ? <CellLink href={`/portal/admin/customers/?q=${encodeURIComponent(q ?? '')}`} className="text-[11.5px] font-medium">See all</CellLink> : undefined}
      flush
    >
      {customers.rows.length ? (
        <Table>
          <THead>
            <Th>Customer</Th>
            <Th className="hidden @xl:table-cell">Location</Th>
            <Th align="right" className="hidden @xs:table-cell">
              Orders
            </Th>
            <Th align="right">Spent</Th>
          </THead>
          <TBody>
            {customers.rows.slice(0, 10).map((c) => (
              <Tr key={c.shopify_id}>
                <Td className="max-w-[9rem] @md:max-w-[14rem]">
                  <CellLink href={`/portal/admin/customers/${legacyId(c.shopify_id)}/`} className="block truncate">
                    {customerName(c)}
                  </CellLink>
                  <span className="flex min-w-0 items-center gap-1 text-[11px] text-adm-muted">
                    <span className="min-w-0 truncate">{c.email}</span>
                    {c.is_dealer && <Badge tone="gold">Dealer</Badge>}
                  </span>
                </Td>
                <Td muted className="hidden @xl:table-cell">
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
              </Tr>
            ))}
          </TBody>
        </Table>
      ) : (
        <Empty>No customers match.</Empty>
      )}
    </BoxSection>
  )
  const found = [orders && `${num(orders.total)} ${orders.total === 1 ? 'order' : 'orders'}`, customers && `${num(customers.total)} ${customers.total === 1 ? 'customer' : 'customers'}`]
    .filter(Boolean)
    .join(' · ')

  return (
    <>
      <PageHeader
        title="Search"
        help={{
          what: 'Find orders and customers in one place, by number, name, email, phone, company or product. Type a few letters or numbers and press Enter.',
          points: [
            'Orders match on order number, customer name, email, city, state or product.',
            'Customers match on name, email, phone, company, city, state or tag (label).',
            'Each list shows the top 10. Click See all for the rest.',
            'You only see the lists your login is allowed to open.',
          ],
        }}
      />

      <PageBox
        icon={<Search />}
        title={q ? `Results for “${q}”` : 'Orders and customers'}
        meta={q ? found || undefined : 'Type a few letters or numbers and press Enter'}
        helpLabel="search results"
        help={{
          what: 'What matches your search. Orders on one side, customers on the other (one under the other on a small screen).',
          points: ['Each list shows the top 10. See all opens the full list with the same search.'],
        }}
        summary={false}
        toolbar={<SearchBox base="/portal/admin/search/" params={{}} value={q} placeholder="Search orders and customers…" className="sm:max-w-md" />}
      >
        {q && ordersPart && customersPart ? (
          <BoxColumns>
            {ordersPart}
            {customersPart}
          </BoxColumns>
        ) : q && (ordersPart || customersPart) ? (
          ordersPart || customersPart
        ) : (
          <Empty>Search by order number, name, email, phone, company or product.</Empty>
        )}
      </PageBox>
    </>
  )
}
