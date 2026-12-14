import type { Metadata } from 'next'
import { StaffNotesPanel } from '@/components/curtis/live/StaffNotesPanel'
import { reviewStatusLabel } from '@/lib/warranty/review-shared'
import { notFound } from 'next/navigation'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { getCustomerDetail } from '@/lib/portal/admin/details'
import { channelLabel, customerName } from '@/lib/portal/admin/sales'
import { ago, dateLong, dateShort, humanize, money, money0, num, shopifyAdminUrl } from '@/lib/portal/admin/format'
import type { MailingAddress } from '@/lib/shopify/commerce-map'
import { Contact, Globe, Package, ShoppingBag } from 'lucide-react'
import {
  BackLink,
  Badge,
  CellLink,
  Empty,
  ExternalButton,
  FinancialBadge,
  FulfillmentBadge,
  HelpLabel,
  InfoTip,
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
import { PagePanel, PanelGrid, PanelNote, PanelStat } from '@/components/portal/admin/PagePanel'
import { BarList } from '@/components/portal/admin/BarList'
import { TrackingLinks } from '@/components/portal/admin/OrderShipments'
import { boxCount } from '@/lib/orders/shipments'
import { ViewAsButton } from '@/components/portal/admin/ViewAsButton'
import { SERIES } from '@/components/portal/admin/series'

type Params = Promise<{ id: string }>

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const detail = await getCustomerDetail((await params).id).catch(() => null)
  return { title: detail ? customerName(detail.row) : 'Customer' }
}

function addressText(a: MailingAddress) {
  return [a.company, [a.address1, a.address2].filter(Boolean).join(', '), [a.city, a.provinceCode || a.province, a.zip].filter(Boolean).join(', ')]
    .filter(Boolean)
    .join(' · ')
}

export default async function AdminCustomerPage({ params }: { params: Params }) {
  await requirePortalAdmin('customers')
  const { id } = await params
  const detail = await getCustomerDetail(id)
  if (!detail) notFound()
  const { row: c, orders, products, proUser, leads, warranties } = detail
  const mirrored = orders.reduce((n, o) => n + o.sales, 0)
  const spent = c.amount_spent ?? 0
  const first = orders.at(-1)?.created
  const last = orders[0]?.created ?? c.payload.lastOrder?.createdAt ?? null

  const about = [c.default_address?.company, [c.default_address?.city, c.default_address?.provinceCode].filter(Boolean).join(', '), `customer since ${dateLong(c.shopify_created_at)}`]
    .filter(Boolean)
    .join(' · ')

  return (
    <>
      <BackLink href="/portal/admin/customers/">Customers</BackLink>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {customerName(c)}
            {c.is_dealer && <Badge tone="gold">Dealer</Badge>}
            {c.is_commercial && <Badge tone="info">Commercial</Badge>}
            {c.state === 'ENABLED' && <Badge tone="neutral">Has store account</Badge>}
          </span>
        }
        actions={<ExternalButton href={shopifyAdminUrl('customers', c.shopify_id)}>Open in Shopify</ExternalButton>}
        helpLabel="this customer"
        help={{
          what: 'One customer: what they bought, how to reach them, and what they did on our website.',
          points: [
            'Dealer: they have a Dealer, Pro or Professional tag (label) in Shopify. Commercial: a business tag, like Fleet.',
            '“Has store account” means they made a login on our online store.',
            'You can only look here. To change their details, click Open in Shopify (the system that runs our online store).',
            'Their company, town and the date they became a customer are at the top of the Contact tab.',
            'The tabs switch between their orders, their contact details, the products they bought and (when there is any) their activity on our website. Their spending is in the panel on the right (the Summary button on smaller screens).',
          ],
        }}
      />

      <PagePanel
        title="Customer"
        help={{
          what: 'This customer’s buying at a glance.',
          points: ['Lifetime spend, Orders and Avg. order are all-time, as Shopify counts them.', 'Last order is their newest order.'],
        }}
      >
        <PanelStat hero label="Lifetime spend" value={money0(spent)} sub="all-time, per Shopify" help="Everything this customer has spent with us, all time, as Shopify counts it." />
        <PanelStat
          label="Orders"
          value={num(c.number_of_orders)}
          sub={`${orders.length} in the order history here`}
          help="How many orders they have placed, all time, as Shopify counts them. The small text says how many are in our own order history."
        />
        <PanelGrid>
          <PanelStat compact label="Avg. order" value={money0(c.number_of_orders ? spent / c.number_of_orders : 0)} help="Lifetime spend divided by the number of orders." />
          <PanelStat compact label="Last order" value={last ? dateShort(last) : '—'} sub={last ? ago(last) : 'no orders yet'} help="The date of their newest order, and how long ago that was." />
        </PanelGrid>
        <PanelNote>Customer since {dateLong(c.shopify_created_at)}.</PanelNote>
      </PagePanel>

      <PageBox
        tabsLabel="Customer details"
        views={[
          {
            id: 'orders',
            label: 'Orders',
            icon: <ShoppingBag />,
            count: orders.length,
            title: 'Orders',
            meta: orders.length ? `${money0(mirrored)} across ${orders.length} · ${dateShort(first)} – ${dateShort(orders[0]?.created)}` : undefined,
            help: {
              what: 'Their orders in our order history, newest first. Older orders are only in Shopify.',
              points: [
                'This also finds orders placed with the same email address.',
                'Totals are after refunds, with tax and shipping. A cancelled order shows $0 and “Cancelled”.',
                'Under Fulfillment, each box’s tracking number (on a phone, how many boxes). Click a number to open FedEx (or the carrier). A blue dot means delivered, yellow a delivery problem. Open the order to see every box.',
              ],
            },
            content: orders.length ? (
              <Table>
                <THead>
                  <Th>Order</Th>
                  <Th>Date</Th>
                  <Th className="hidden @2xl:table-cell">Items</Th>
                  <Th className="hidden @3xl:table-cell">Channel</Th>
                  <Th>Payment</Th>
                  <Th>Fulfillment</Th>
                  <Th align="right">Total</Th>
                </THead>
                <TBody>
                  {orders.map((o) => (
                    <Tr key={o.shopify_id}>
                      <Td>
                        <CellLink href={`/portal/admin/orders/${o.legacy_resource_id}/`}>{o.name}</CellLink>
                      </Td>
                      <Td muted>{dateShort(o.created)}</Td>
                      <Td muted className="hidden max-w-[16rem] truncate @2xl:table-cell">
                        {o.items}
                      </Td>
                      <Td muted className="hidden @3xl:table-cell">
                        {channelLabel(o.source_name).replace(' (phone & specialists)', '')}
                      </Td>
                      <Td>
                        <FinancialBadge status={o.financial_status} />
                      </Td>
                      <Td>
                        <FulfillmentBadge status={o.fulfillment_status} cancelled={o.cancelled} />
                        {!o.cancelled && o.shipments.length > 0 && (
                          <>
                            <span className="mt-1 hidden @md:block">
                              <TrackingLinks shipments={o.shipments} />
                            </span>
                            <span className="mt-0.5 block text-[11px] text-adm-muted @md:hidden">
                              {boxCount(o.shipments)} box{boxCount(o.shipments) === 1 ? '' : 'es'}
                            </span>
                          </>
                        )}
                      </Td>
                      <Td align="right" className="font-semibold text-adm-ink">
                        {money(o.sales)}
                      </Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
            ) : (
              <Empty>
                {c.number_of_orders
                  ? `${c.number_of_orders} order${c.number_of_orders === 1 ? '' : 's'} in Shopify, all older than the order history kept here.`
                  : 'No orders yet.'}
              </Empty>
            ),
          },
          {
            id: 'contact',
            label: 'Contact',
            icon: <Contact />,
            title: 'Contact and account',
            meta: about,
            help: {
              what: 'How to reach this customer, where they are, their Pro Hub login, and the tags and notes our staff added in Shopify.',
              points: ['The line under the title: their company and town, and when they became a customer in Shopify.'],
            },
            content: (
              <>
                <BoxColumns>
                  <BoxSection flush title="Contact">
                    <KV
                      rows={[
                        ['Email', c.email ? <a key="e" href={`mailto:${c.email}`} className="hover:underline">{c.email}</a> : '—'],
                        ['Phone', c.phone ? <a key="p" href={`tel:${c.phone}`} className="hover:underline">{c.phone}</a> : '—'],
                        [
                          <HelpLabel key="em" help="Did they agree to get our marketing emails? “Subscribed” means yes.">
                            Email marketing
                          </HelpLabel>,
                          humanize(c.email_marketing_state),
                        ],
                        [
                          <HelpLabel key="sms" help="Did they agree to get our marketing text messages? “Subscribed” means yes.">
                            SMS marketing
                          </HelpLabel>,
                          humanize(c.sms_marketing_state),
                        ],
                        [
                          <HelpLabel key="tx" help="“Yes” means Shopify does not charge them sales tax.">
                            Tax exempt
                          </HelpLabel>,
                          c.tax_exempt ? 'Yes' : 'No',
                        ],
                      ]}
                    />
                  </BoxSection>
                  <BoxSection flush title="Addresses" meta={`${c.addresses.length || (c.default_address ? 1 : 0)} on file`}>
                    {c.addresses.length || c.default_address ? (
                      <ul className="divide-y divide-adm-line-soft text-[12.5px]">
                        {(c.addresses.length ? c.addresses : [c.default_address!]).map((a, i) => (
                          <li key={i} className="px-3 py-1.5 text-adm-text">
                            {i === 0 && <span className="mr-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-adm-faint">Default</span>}
                            {addressText(a)}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <Empty>No address on file.</Empty>
                    )}
                  </BoxSection>
                </BoxColumns>
                <BoxColumns>
                  <BoxSection
                    flush
                    title="Pro Hub"
                    help="The Pro Hub is the part of our website where dealers and contractors sign in. This shows their login there, if they have one."
                    actions={
                      proUser ? (
                        <>
                          <ViewAsButton proUserId={proUser.id} name={proUser.email} />
                          <InfoTip
                            label="View as"
                            className="-ml-1"
                            help={{
                              what: 'Opens the Pro Hub in a new tab, signed in as this person, so you see what they see.',
                              points: [
                                'Anything you do there is saved to their account, as if they did it.',
                                'Just looking changes nothing.',
                                'You can’t change their password there.',
                                'We keep a record of every View as.',
                              ],
                            }}
                          />
                        </>
                      ) : undefined
                    }
                  >
                    {proUser ? (
                      <KV
                        rows={[
                          ['Account', proUser.email],
                          ['Last sign-in', proUser.last_login_at ? `${dateShort(proUser.last_login_at)} · ${ago(proUser.last_login_at)}` : 'Never signed in'],
                          ['Joined', dateLong(proUser.created_at)],
                          [
                            <HelpLabel key="pw" help="“No” means they sign in with a link we email them, not with a password.">
                              Password set
                            </HelpLabel>,
                            proUser.password_hash ? 'Yes' : 'No (email link only)',
                          ],
                        ]}
                      />
                    ) : (
                      <Empty>No Pro Hub account.</Empty>
                    )}
                  </BoxSection>
                  <BoxSection
                    flush
                    title="Tags & notes"
                    help="Labels and notes our staff added to this customer in Shopify. “Synced” is when we last copied this record from Shopify."
                  >
                    <div className="flex flex-wrap gap-1 px-3 py-2">{c.tags.length ? c.tags.map((t) => <Tag key={t}>{t}</Tag>) : <span className="text-[12.5px] text-adm-faint">No tags</span>}</div>
                    {c.note && <p className="border-t border-adm-line px-3 py-2 text-[12.5px] text-adm-text">{c.note}</p>}
                    <p className="border-t border-adm-line px-3 py-1.5 text-[11px] text-adm-faint">Synced {ago(c.synced_at)}</p>
                  </BoxSection>
                </BoxColumns>
              </>
            ),
          },
          {
            id: 'products',
            label: 'Products bought',
            icon: <Package />,
            title: 'Products bought',
            meta: 'from orders in the history here',
            help: 'What they bought, product by product, from the orders on the Orders tab. Cancelled orders are left out. Each bar is the price of those items, without shipping or tax.',
            content: (
              <BarList
                rows={products.map((p) => ({ key: p.title, label: p.title, value: p.sales, meta: `${num(p.units)} units` }))}
                color={SERIES.volume}
                empty="No product history yet."
              />
            ),
          },
          ...(leads.length > 0 || warranties.length > 0
            ? [
                {
                  id: 'activity',
                  label: 'Site activity',
                  icon: <Globe />,
                  count: leads.length + warranties.length,
                  title: 'Site activity',
                  meta: 'forms on crazyseal.com with this email',
                  help: 'Forms sent on our website with this customer’s email: quote requests, dealer applications, and warranty sign-ups as the owner or the installer. Click one to open it.',
                  content: (
                    <ul className="divide-y divide-adm-line-soft text-[12.5px]">
                      {leads.map((l) => (
                        <li key={l.id} className="flex flex-wrap items-center gap-2 px-3 py-1.5">
                          <Badge tone={l.lead_type === 'business' ? 'gold' : 'info'}>{l.lead_type === 'business' ? 'Dealer application' : 'Quote request'}</Badge>
                          <CellLink href={`/portal/admin/leads/${l.id}/`}>{l.business_name ?? l.project_type ?? 'View lead'}</CellLink>
                          <span className="min-w-0 flex-1 truncate text-adm-muted">{l.message}</span>
                          <span className="text-[11px] text-adm-muted">{dateShort(l.created_at)}</span>
                        </li>
                      ))}
                      {warranties.map((w) => (
                        <li key={w.id} className="flex flex-wrap items-center gap-2 px-3 py-1.5">
                          <Badge tone="good">Warranty</Badge>
                          <CellLink href={`/portal/admin/warranties/${w.id}/`}>{w.install_type === 'contractor' ? 'Installed by a pro' : w.install_type === 'diy' ? 'DIY install' : 'Registration'}</CellLink>
                          <span className="flex-1 text-adm-muted">{reviewStatusLabel(w.status)}</span>
                          <span className="text-[11px] text-adm-muted">{dateShort(w.created_at)}</span>
                        </li>
                      ))}
                    </ul>
                  ),
                },
              ]
            : []),
        ]}
      >
        {/* Calls, notes and follow-ups staff logged about it (Curtis Live), under every tab. */}
        <StaffNotesPanel type="customer" id={id} section />
      </PageBox>
    </>
  )
}
