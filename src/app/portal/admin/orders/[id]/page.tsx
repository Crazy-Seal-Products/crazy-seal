import type { ReactNode } from 'react'
import { StaffNotesPanel } from '@/components/curtis/live/StaffNotesPanel'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { CreditCard, Info, Package, Truck, UserRound } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import {
  getOrderDetail,
  type OrderDiscountApplication,
  type OrderRefund,
  type OrderShippingLine,
  type OrderTransaction,
} from '@/lib/portal/admin/details'
import { channelLabel } from '@/lib/portal/admin/sales'
import { ago, dateShort, dateTime, humanize, legacyId, money, num, shopifyAdminUrl, timeOfDay } from '@/lib/portal/admin/format'
import type { MailingAddress } from '@/lib/shopify/commerce-map'
import { orderPageUrl } from '@/lib/orders/links'
import { boxCount, shipmentsFromFulfillments } from '@/lib/orders/shipments'
import { shipmentEmailNotes } from '@/lib/orders/shipment-email'
import { CopyLinkButton } from '@/components/portal/admin/CopyLinkButton'
import { OrderShipments } from '@/components/portal/admin/OrderShipments'
import {
  BackLink,
  Badge,
  CellLink,
  Empty,
  ExternalButton,
  FinancialBadge,
  FulfillmentBadge,
  HelpLabel,
  KV,
  PageHeader,
  Table,
  Tag,
  TBody,
  Td,
  Th,
  THead,
  Tr,
} from '@/components/portal/admin/ui'
import { BoxColumns, BoxSection, PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelGrid, PanelStat } from '@/components/portal/admin/PagePanel'

type Params = Promise<{ id: string }>

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params
  const detail = await getOrderDetail(id).catch(() => null)
  return { title: detail ? `Order ${detail.row.name}` : 'Order' }
}

function amount(bag?: { shopMoney?: { amount?: string | null } | null } | null) {
  const v = bag?.shopMoney?.amount
  return v == null ? null : Number(v)
}

function Address({ a }: { a: MailingAddress | null }) {
  if (!a) return <Empty>None on file.</Empty>
  return (
    <address className="px-3 py-2 text-[12.5px] not-italic leading-relaxed text-adm-text">
      <span className="font-semibold text-adm-ink">{a.name || [a.firstName, a.lastName].filter(Boolean).join(' ')}</span>
      {a.company && <span className="block text-adm-soft">{a.company}</span>}
      <span className="block">{[a.address1, a.address2].filter(Boolean).join(', ')}</span>
      <span className="block">{[a.city, a.provinceCode || a.province, a.zip].filter(Boolean).join(', ')}</span>
      {a.country && <span className="block text-adm-muted">{a.country}</span>}
      {a.phone && <span className="block text-adm-soft">{a.phone}</span>}
    </address>
  )
}

export default async function AdminOrderPage({ params }: { params: Params }) {
  await requirePortalAdmin('orders')
  const { id } = await params
  const detail = await getOrderDetail(id)
  if (!detail) notFound()
  const { row: o, items, customer } = detail
  const p = o.payload

  const shipments = shipmentsFromFulfillments(p.fulfillments)
  const boxes = boxCount(shipments)
  const pageUrl = orderPageUrl(o.shopify_id)
  const shipmentEmails = await shipmentEmailNotes(o.shopify_id, shipments.map((sh) => sh.id))
  const transactions = (p.transactions ?? []) as OrderTransaction[]
  const refunds = (p.refunds ?? []) as OrderRefund[]
  const shippingLines = (p.shippingLines?.nodes ?? []) as OrderShippingLine[]
  const discounts = (p.discountApplications?.nodes ?? []) as OrderDiscountApplication[]
  const attributes = (p.customAttributes ?? []).filter((a) => a.key && a.value)
  const net = o.cancelled_at ? 0 : o.current_total_price ?? o.total_price
  const units = items.reduce((n, i) => n + Number(i.current_quantity ?? i.quantity ?? 0), 0)

  return (
    <>
      <BackLink href="/portal/admin/orders/">Orders</BackLink>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {o.name}
            <FinancialBadge status={o.financial_status} />
            <FulfillmentBadge status={o.fulfillment_status} cancelled={Boolean(o.cancelled_at)} />
          </span>
        }
        helpLabel="this order"
        help={{
          what: 'One order: what was bought, what it cost, how it was paid and where it goes. You can only look here; make changes in Shopify.',
          points: [
            'The first badge shows payment, like Paid or Pending (waiting for money).',
            'The second badge shows shipping. “Fulfilled” means shipped, “Unfulfilled” means not yet.',
            'When the order was placed and where it came from are in the panel on the right (the Summary button on smaller screens) and on the Details tab.',
            'The tabs switch between the items, the customer and addresses, shipping, payments and other details.',
            'Open in Shopify (the system that runs our online store) opens this order there, where you can refund, ship or edit it.',
          ],
        }}
        actions={<ExternalButton href={shopifyAdminUrl('orders', o.shopify_id)}>Open in Shopify</ExternalButton>}
      />

      <PagePanel
        title="Order"
        help={{
          what: 'This order at a glance: what it is worth now, when it was placed and where it came from, and how much of it has shipped.',
          points: ['Make changes in Shopify, with Open in Shopify at the top.'],
        }}
      >
        <PanelStat
          hero
          label="Net sales"
          value={money(net)}
          sub={`Order total ${money(o.total_price)}`}
          help="What the order is worth now: the order total after refunds and changes. A cancelled order counts as $0. Our sales numbers add this up."
        />
        <PanelStat
          label="Placed"
          value={dateShort(o.shopify_created_at)}
          sub={`${timeOfDay(o.shopify_created_at)} · ${channelLabel(o.source_name)}${o.po_number ? ` · PO ${o.po_number}` : ''}`}
          help="When the order was placed, and where it came from: our website (Online store), or an order our staff made for a customer (Draft orders)."
        />
        <PanelGrid>
          <PanelStat compact label="Units" value={num(units)} help="How many items are in the order now. Refunded or removed items are not counted." />
          <PanelStat compact label="Boxes" value={num(boxes)} help="How many boxes have shipped for this order. Big orders often ship as several boxes." />
        </PanelGrid>
        {Number(o.total_outstanding ?? 0) > 0 && <PanelStat label="Balance due" value={money(o.total_outstanding)} help="Money the customer still owes on this order." />}
        {Number(o.total_refunded ?? 0) > 0 && <PanelStat label="Refunded" value={`−${money(o.total_refunded)}`} help="Money we gave back on this order. It is already taken off Net sales." />}
      </PagePanel>

      <PageBox
        tabsLabel="Order details"
        views={[
          {
            id: 'items',
            label: 'Items',
            icon: <Package />,
            count: items.length,
            title: 'Items',
            meta: `${num(units)} unit${units === 1 ? '' : 's'}`,
            help: {
              what: 'What the customer bought, and how the order total adds up.',
              points: ['Under Qty, red shows items refunded, and yellow shows items still to ship.', 'A crossed-out price is the price before a discount.'],
            },
            content: (
              <>
                <Table>
                  <THead>
                    <Th>Product</Th>
                    <Th className="hidden @xl:table-cell" help="SKU (stock code): the short code we use to tell products apart.">
                      SKU
                    </Th>
                    <Th align="right">Qty</Th>
                    <Th align="right" className="hidden @sm:table-cell">
                      Unit
                    </Th>
                    <Th align="right">Total</Th>
                  </THead>
                  <TBody>
                    {items.map((li) => {
                      const refunded = Number(li.quantity ?? 0) - Number(li.current_quantity ?? li.quantity ?? 0)
                      return (
                        <Tr key={li.shopify_id}>
                          <Td className="max-w-[22rem] whitespace-normal">
                            {li.product_shopify_id ? (
                              <CellLink href={`/portal/admin/products/${legacyId(li.product_shopify_id)}/`}>{li.title}</CellLink>
                            ) : (
                              <span className="font-semibold text-adm-ink">{li.title}</span>
                            )}
                            {li.variant_title && li.variant_title !== 'Default Title' && (
                              <span className="block text-[11.5px] text-adm-muted">{li.variant_title}</span>
                            )}
                            <span className="block text-[11.5px] text-adm-muted @sm:hidden">{money(li.discounted_unit_price ?? li.original_unit_price)} each</span>
                          </Td>
                          <Td muted className="hidden @xl:table-cell">
                            {li.sku ?? '—'}
                          </Td>
                          <Td align="right">
                            {num(li.quantity)}
                            {refunded > 0 && <span className="block text-[10.5px] text-adm-red">−{refunded} refunded</span>}
                            {Number(li.unfulfilled_quantity ?? 0) > 0 && (
                              <span className="block text-[10.5px] text-adm-warn">{li.unfulfilled_quantity} to ship</span>
                            )}
                          </Td>
                          <Td align="right" muted className="hidden @sm:table-cell">
                            {money(li.discounted_unit_price ?? li.original_unit_price)}
                            {li.original_unit_price != null && li.discounted_unit_price != null && li.discounted_unit_price < li.original_unit_price && (
                              <span className="block text-[10.5px] line-through">{money(li.original_unit_price)}</span>
                            )}
                          </Td>
                          <Td align="right" className="font-semibold text-adm-ink">
                            {money(li.discounted_total)}
                          </Td>
                        </Tr>
                      )
                    })}
                  </TBody>
                </Table>
                <KV
                  className="border-t border-adm-line"
                  rows={[
                    ['Subtotal', money(o.subtotal_price)],
                    ...(Number(o.total_discounts ?? 0) > 0
                      ? ([[`Discounts${o.discount_codes.length ? ` (${o.discount_codes.join(', ')})` : ''}`, `−${money(o.total_discounts)}`]] as [string, string][])
                      : []),
                    [`Shipping${shippingLines[0]?.title ? ` · ${shippingLines[0].title}` : ''}`, money(o.total_shipping)],
                    ['Tax', money(o.total_tax)],
                    [<span key="t" className="font-semibold text-adm-ink">Order total</span>, <span key="v" className="font-semibold text-adm-ink">{money(o.total_price)}</span>],
                    ...(Number(o.total_refunded ?? 0) > 0 ? ([['Refunded', `−${money(o.total_refunded)}`]] as [string, string][]) : []),
                    [
                      <HelpLabel
                        key="n"
                        label="Net sales"
                        help="What the order is worth now: the order total after refunds and changes. A cancelled order counts as $0. Our sales numbers add this up."
                      >
                        <span className="font-semibold text-adm-gold-text">Net sales</span>
                      </HelpLabel>,
                      <span key="nv" className="font-semibold text-adm-gold-text">{money(net)}</span>,
                    ],
                    ...(Number(o.total_outstanding ?? 0) > 0
                      ? ([[<HelpLabel key="b" help="Money the customer still owes on this order.">Balance due</HelpLabel>, money(o.total_outstanding)]] as [ReactNode, string][])
                      : []),
                  ]}
                />
              </>
            ),
          },
          {
            id: 'customer',
            label: 'Customer',
            icon: <UserRound />,
            title: 'Customer',
            meta: customer ? customer.display_name ?? customer.email : o.email ?? undefined,
            help: 'Who placed this order. Orders and Lifetime spend count all of their orders, for all time, as Shopify counts them.',
            content: (
              <>
                <BoxSection flush>
                  {customer ? (
                    <KV
                      rows={[
                        [
                          'Name',
                          <CellLink key="c" href={`/portal/admin/customers/${customer.legacy_resource_id}/`}>
                            {customer.display_name ?? customer.email}
                          </CellLink>,
                        ],
                        ['Email', o.email ?? customer.email ?? '—'],
                        ['Phone', o.phone ?? o.shipping_address?.phone ?? '—'],
                        ['Orders', num(customer.number_of_orders)],
                        ['Lifetime spend', money(customer.amount_spent)],
                        ...(customer.tags.length
                          ? ([
                              [
                                <HelpLabel key="tl" label="Customer tags" help="Labels our staff put on this customer in Shopify. A Dealer, Pro or Professional tag marks a dealer.">
                                  Tags
                                </HelpLabel>,
                                <span key="t" className="flex flex-wrap justify-end gap-1">
                                  {customer.tags.map((t) => (
                                    <Tag key={t}>{t}</Tag>
                                  ))}
                                </span>,
                              ],
                            ] as [ReactNode, ReactNode][])
                          : []),
                      ]}
                    />
                  ) : (
                    <KV rows={[['Email', o.email ?? '—'], ['Phone', o.phone ?? '—']]} />
                  )}
                </BoxSection>
                <BoxColumns>
                  <BoxSection flush title="Ship to">
                    <Address a={o.shipping_address} />
                  </BoxSection>
                  <BoxSection flush title="Bill to">
                    <Address a={o.billing_address} />
                  </BoxSection>
                </BoxColumns>
              </>
            ),
          },
          {
            id: 'fulfillment',
            label: 'Shipments',
            icon: <Truck />,
            count: boxes,
            title: 'Shipments',
            meta: boxes ? `${boxes} box${boxes === 1 ? '' : 'es'}` : undefined,
            help: {
              what: 'Every box sent for this order. Thermo ships big orders as several boxes, and FedEx often delivers them on different days.',
              points: [
                'Click a tracking number to open the carrier’s tracking page (FedEx for almost every order).',
                'The coloured label is where the box is now: Shipped, In transit, Out for delivery or Delivered. Yellow means a delivery problem.',
                'Expected is the carrier’s guess. It can change.',
                'Latest scan is the last thing the carrier reported. Click it to see the most recent scans (up to 10).',
                'Copy customer link copies the customer’s own order page. Text or email it to them. It needs no login, so only send it to this order’s customer.',
              ],
            },
            content: (
              <BoxSection
                flush
                actions={
                  pageUrl ? (
                    <>
                      <CopyLinkButton url={pageUrl}>Copy customer link</CopyLinkButton>
                      <ExternalButton href={pageUrl}>Customer’s page</ExternalButton>
                    </>
                  ) : undefined
                }
              >
                <OrderShipments
                  shipments={shipments}
                  fulfillmentStatus={o.fulfillment_status}
                  cancelled={Boolean(o.cancelled_at)}
                  unshipped={items.reduce((n, i) => n + Math.max(0, Number(i.unfulfilled_quantity ?? 0)), 0)}
                  placedAt={o.processed_at ?? o.shopify_created_at}
                  emails={shipmentEmails}
                />
              </BoxSection>
            ),
          },
          {
            id: 'payments',
            label: 'Payments',
            icon: <CreditCard />,
            count: transactions.length,
            title: 'Payments',
            meta: (o.payment_gateway_names ?? []).map(humanize).join(', ') || undefined,
            help: {
              what: 'Every time money moved on this order: payments we took and money we gave back.',
              points: [
                'A red amount is a refund (money we gave back).',
                'Status: blue Success worked, red Failure or Error did not, and yellow is still waiting.',
              ],
            },
            content: (
              <>
                {transactions.length ? (
                  <Table>
                    <THead>
                      <Th>When</Th>
                      <Th
                        help={{
                          what: 'What kind of money movement this was.',
                          points: [
                            'Sale: the card was charged right away.',
                            'Authorization: the card was approved, but not charged yet.',
                            'Capture: the approved money was collected.',
                            'Refund: money we gave back.',
                          ],
                        }}
                      >
                        Kind
                      </Th>
                      <Th className="hidden @xl:table-cell" help="The company that handled the payment, like a card payment service.">
                        Gateway
                      </Th>
                      <Th className="hidden @sm:table-cell">Status</Th>
                      <Th align="right">Amount</Th>
                    </THead>
                    <TBody>
                      {transactions.map((t) => {
                        const status = (
                          <Badge tone={t.status === 'SUCCESS' ? 'good' : t.status === 'FAILURE' || t.status === 'ERROR' ? 'bad' : 'warn'}>{humanize(t.status)}</Badge>
                        )
                        return (
                          <Tr key={t.id}>
                            <Td muted className="whitespace-normal @md:whitespace-nowrap">
                              {dateTime(t.processedAt)}
                            </Td>
                            <Td>
                              {humanize(t.kind)}
                              <span className="mt-0.5 block @sm:hidden">{status}</span>
                            </Td>
                            <Td muted className="hidden @xl:table-cell">
                              {t.formattedGateway ?? humanize(t.gateway)}
                            </Td>
                            <Td className="hidden @sm:table-cell">{status}</Td>
                            <Td align="right" className={t.kind === 'REFUND' ? 'text-adm-red' : 'text-adm-ink'}>
                              {t.kind === 'REFUND' ? '−' : ''}
                              {money(amount(t.amountSet))}
                            </Td>
                          </Tr>
                        )
                      })}
                    </TBody>
                  </Table>
                ) : (
                  <Empty>No payment transactions recorded (manual or draft payment).</Empty>
                )}
                {refunds.length > 0 && (
                  <KV
                    className="border-t border-adm-line"
                    rows={refunds.map((r) => [`Refund · ${dateTime(r.createdAt)}${r.note ? ` · ${r.note}` : ''}`, `−${money(amount(r.totalRefundedSet))}`])}
                  />
                )}
              </>
            ),
          },
          {
            id: 'details',
            label: 'Details',
            icon: <Info />,
            title: 'Details',
            help: 'More about this order from Shopify: when it was placed, where it came from, its discounts, tags, returns, any custom fields, and the order note.',
            content: (
              <>
                <KV
                  rows={[
                    ['Placed', dateTime(o.shopify_created_at)],
                    ...(o.po_number ? ([['PO number', o.po_number]] as [string, string][]) : []),
                    [
                      <HelpLabel key="c" help="Where the order came from: our website (Online store), or an order our staff made for a customer (Draft orders).">
                        Channel
                      </HelpLabel>,
                      channelLabel(o.source_name),
                    ],
                    ['Discounts', discounts.length ? discounts.map((d) => d.code ?? d.title).filter(Boolean).join(', ') : '—'],
                    [
                      <HelpLabel key="tg" label="Order tags" help="Labels on this order. Sales reps tag dealer orders “Dealer” and add their own name.">
                        Tags
                      </HelpLabel>,
                      o.tags.length ? <span className="flex flex-wrap justify-end gap-1">{o.tags.map((t) => <Tag key={t}>{t}</Tag>)}</span> : '—',
                    ],
                    ['Return status', humanize(o.return_status)],
                    ...(o.cancelled_at ? ([['Cancelled', `${dateTime(o.cancelled_at)} · ${humanize(o.cancel_reason)}`]] as [string, string][]) : []),
                    ...(o.closed_at
                      ? ([
                          [
                            <HelpLabel key="cl" help="When the order was closed (filed away as done) in Shopify. Closed orders still count in sales.">
                              Closed
                            </HelpLabel>,
                            dateTime(o.closed_at),
                          ],
                        ] as [ReactNode, string][])
                      : []),
                    ...attributes.map((a) => [a.key!, a.value!] as [string, string]),
                    [<HelpLabel key="s" help="When we last copied this order from Shopify into this admin.">Synced</HelpLabel>, ago(o.synced_at)],
                  ]}
                />
                {o.note && <p className="border-t border-adm-line px-3 py-2 text-[12.5px] text-adm-text">{o.note}</p>}
              </>
            ),
          },
        ]}
      >
        {/* Calls, notes and follow-ups staff logged about it (Curtis Live), under every tab. */}
        <StaffNotesPanel type="order" id={id} section />
      </PageBox>
    </>
  )
}
