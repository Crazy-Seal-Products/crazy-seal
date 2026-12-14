import type { Metadata } from 'next'
import { StaffNotesPanel } from '@/components/curtis/live/StaffNotesPanel'
import type { ReactNode } from 'react'
import { sweepEndedCheckoutsSoon } from '@/lib/quotes/checkout'
import { confirmOrdersSoon } from '@/lib/quotes/confirmation'
import { editSavedNote, quoteSendState } from '@/lib/quotes/send-state'
import { notFound } from 'next/navigation'
import { adminCan, requirePortalAdmin } from '@/lib/portal/admin/auth'
import { dateTime, money, pct } from '@/lib/portal/admin/format'
import { one, type SearchParams } from '@/lib/portal/admin/params'
import { getRepRoster, repForAdmin } from '@/lib/portal/admin/reps'
import { canDeleteQuotes } from '@/lib/portal/admin/sections'
import { hybridSplit, minPatchGallons, roofSqft, roofSummary } from '@/lib/pricing/engine'
import { discountLabel, HANDOFF_LABEL, MISSING_LABEL, type RoofInputs } from '@/lib/pricing/types'
import { createAdminClient } from '@/lib/supabase/admin'
import { getQuote } from '@/lib/quotes/data'
import { listQuoteEvents } from '@/lib/quotes/events'
import { quoteUrl } from '@/lib/quotes/token'
import { isExpired, QUOTE_STATUS_LABEL, repSeesQuote, staffCanEdit, type QuoteStatus } from '@/lib/quotes/types'
import { History, Package, ShoppingCart, UserRound } from 'lucide-react'
import { BackLink, Badge, CellLink, ExternalButton, HelpLabel, KV, PageHeader } from '@/components/portal/admin/ui'
import { BoxColumns, BoxSection, PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelStat } from '@/components/portal/admin/PagePanel'
import { AdminQuoteLines } from '@/components/quotes/admin/AdminQuoteLines'
import { DeleteQuoteButton, OverrideForm, QuoteNoteForm, QuoteStaffActions } from '@/components/quotes/admin/QuoteAdminActions'
import { QuoteSendPanel } from '@/components/quotes/admin/QuoteSendPanel'

/** So a rep knows to ask: a quote with no seams has only its kit's Crazy Patch, or none on a flat roof over 500 sq ft. */
function noSeamsNote(inputs: RoofInputs): string {
  if (inputs.seamsFt > 0) return ''
  return minPatchGallons(inputs.application, inputs.installMethod, roofSqft(inputs), hybridSplit(inputs)?.deckSqft ?? 0) > 0 ? ' · no seams given, so Crazy Patch is the kit amount' : ' · no seams given, so no Crazy Patch'
}

type Params = Promise<{ id: string }>

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const q = await getQuote((await params).id)
  return { title: q ? `${q.number} · ${q.company || q.name}` : 'Quote' }
}

const STATUS_TONE: Record<QuoteStatus, 'good' | 'warn' | 'bad' | 'neutral' | 'info' | 'gold'> = { open: 'info', checkout: 'gold', ordered: 'good', lost: 'bad', cancelled: 'neutral' }
const EVENT_TONE: Record<string, 'good' | 'warn' | 'bad' | 'neutral' | 'info' | 'gold'> = {
  ordered: 'good',
  checkout: 'gold',
  handoff: 'warn',
  duplicate_order: 'bad',
  lost: 'bad',
  cancelled: 'neutral',
  offer: 'gold',
  sent: 'info',
  order_confirmation: 'good',
}

/**
 * One quote for staff: where it stands with the customer first (sent,
 * opened, the price lock, ordered; Send or Resend, Copy link, Edit), then
 * lines with cost and margin (for roles with Pricing), the buyer and their
 * project, the history, and the controls: price override, checkout for a
 * handoff, lost / cancel, link an order by hand, notes.
 */
export default async function AdminQuotePage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const admin = await requirePortalAdmin('quotes')
  // After the sign-in (or the quote) is read, so the page is a request-time one: closes ended
  // offers' checkouts after this response, at most once a minute per server; and sends the order
  // confirmation for any sent quote just paid whose webhook didn't arrive.
  sweepEndedCheckoutsSoon()
  confirmOrdersSoon()
  const quote = await getQuote((await params).id)
  if (!quote) notFound()
  const roster = await getRepRoster()
  // A Sales rep: their own quotes and the website's quotes no rep has yet.
  if (admin.role === 'sales_rep' && !repSeesQuote(quote, repForAdmin(admin, roster)?.id ?? null)) notFound()

  const db = createAdminClient()
  const [showCost, events, contractor, project, order] = await Promise.all([
    adminCan('pricing'),
    listQuoteEvents(quote.id),
    quote.contractor_id ? db.from('contractors').select('id, company, first_name, last_name, payment_terms').eq('id', quote.contractor_id).maybeSingle().then((r) => r.data) : null,
    quote.project_id ? db.from('contractor_projects').select('id, name, stage').eq('id', quote.project_id).maybeSingle().then((r) => r.data) : null,
    quote.shopify_order_id ? db.from('shopify_orders').select('legacy_resource_id, name, total_price').eq('shopify_id', quote.shopify_order_id).maybeSingle().then((r) => r.data) : null,
  ])
  const rep = quote.rep_id ? roster.reps.find((r) => r.id === quote.rep_id)?.name : null
  // Just saved without sending on New quote (?created=1), or saved from Edit (?saved=, editSavedNote).
  const sp = await searchParams
  const created = one(sp.created)
  const saved = one(sp.saved)
  const active = quote.status === 'open' || quote.status === 'checkout'
  const now = new Date().getTime()
  const expired = isExpired(quote, now)
  const sendState = quoteSendState(quote, events, now)
  const justSaved: { tone: 'good' | 'warn'; text: string } | null =
    editSavedNote(saved, { email: quote.email, revision: quote.revision, everSent: Boolean(sendState.lastSent), noPayLink: sendState.lastSent?.noPayLink }) ??
    (created ? { tone: 'good', text: 'Saved. Send it with “Send to customer”, or copy its link to text it.' } : null)

  const merchandise = quote.total - (quote.shipping_total ?? 0)
  const margin = showCost && quote.cost_total != null && merchandise > 0 ? merchandise - quote.cost_total : null

  return (
    <>
      <BackLink href="/portal/admin/quotes/">Quotes</BackLink>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {quote.number} · {quote.company || quote.name}
            <Badge tone={STATUS_TONE[quote.status]}>{QUOTE_STATUS_LABEL[quote.status]}</Badge>
            {quote.handoff && active && <Badge tone="warn">{HANDOFF_LABEL[quote.handoff]}</Badge>}
            {active && expired && <Badge tone="neutral">Offer ended</Badge>}
          </span>
        }
        helpLabel="this quote"
        help={{
          what: 'One quote: the materials and price, who it is for, and everything that happened to it.',
          points: [
            'The price holds until the “Live offer” time under Checkout. After that, press Reprice to get today’s prices.',
            'Each new price makes a new revision (version) of the quote.',
            'The buyer pays through a checkout link: a Shopify draft order (an order we prepare for them to pay). Once it is paid, the quote turns Ordered by itself.',
            '“Buyer’s page” opens the page the buyer sees. Your visit there doesn’t count as theirs.',
            'The roof is under the Materials title. The roof, the revision and when it was priced are also in the panel on the right (the Summary button on smaller screens).',
            'The tabs below switch between Materials (with the price override), the buyer and account, Checkout (the staff buttons) and History (with notes).',
            ...(canDeleteQuotes(admin.role)
              ? ['The bin button deletes the quote for good, with its history. It’s for test quotes and mistakes, and only Admins and Developers have it. An ordered quote can’t be deleted.']
              : []),
          ],
        }}
        actions={
          <>
            <ExternalButton href={quoteUrl(quote.token)}>Buyer’s page</ExternalButton>
            {canDeleteQuotes(admin.role) && (
              <DeleteQuoteButton
                id={quote.id}
                number={quote.number}
                who={quote.company || quote.name}
                total={`${money(quote.total)} · ${QUOTE_STATUS_LABEL[quote.status]} · revision ${quote.revision}`}
                ordered={quote.status === 'ordered' || Boolean(quote.shopify_order_id)}
              />
            )}
          </>
        }
      />

      <PagePanel
        title="Quote"
        help={{
          what: 'This quote at a glance: its price, the roof it is for, and which revision it is on.',
          points: ['It changes when the quote is repriced, edited or given a price override.'],
        }}
      >
        <PanelStat
          hero
          label="Total"
          value={money(quote.total)}
          sub={quote.discount_pct > 0 ? discountLabel(quote.tier_name, quote.discount_pct) : 'No discount'}
          help="The price of the materials after the discount, plus shipping when we know it. Tax is not included."
        />
        {margin != null && (
          <PanelStat
            label="Margin"
            value={pct(margin / merchandise)}
            sub={`${money(margin)} after our cost`}
            help="Margin is the part of the price left after our cost, without shipping. Cost and Margin are for staff only."
          />
        )}
        <PanelStat
          label="Roof"
          value={`${roofSqft(quote.inputs).toLocaleString('en-US')} sq ft`}
          sub={`${roofSummary(quote.inputs)}${noSeamsNote(quote.inputs)}`}
          help="The roof size, what the coating goes over (the old roof or the bare deck), the colour, and feet of seams to patch."
        />
        <PanelStat
          label="Revision"
          value={quote.revision}
          sub={`priced ${dateTime(quote.priced_at)}`}
          help="Each new price makes a new revision (version) of the quote. Underneath: when it was priced."
        />
      </PagePanel>

      <div className="mb-3">
        <QuoteSendPanel
          id={quote.id}
          createdAt={quote.created_at}
          expiresAt={quote.expires_at}
          now={now}
          state={sendState}
          link={quoteUrl(quote.token)}
          payUrl={active && quote.invoice_url && quote.draft_revision === quote.revision ? quote.invoice_url : null}
          order={order ? { name: `${order.name}${order.total_price != null ? ` · ${money(Number(order.total_price))}` : ''}`, href: `/portal/admin/orders/${order.legacy_resource_id}/` } : quote.shopify_order_id ? { name: 'Syncing from Shopify', href: null } : null}
          canEdit={staffCanEdit(quote)}
          active={active}
          justSaved={justSaved}
          portal={quote.source === 'portal'}
        />
      </div>

      <PageBox
        tabsLabel="Quote details"
        // A quote waiting for staff opens on Checkout, where its buttons are.
        initial={quote.handoff && active ? 'checkout' : undefined}
        views={[
          {
            id: 'materials',
            label: 'Materials',
            icon: <Package />,
            count: quote.lines.length,
            title: 'Materials',
            meta: `${quote.lines.length} lines · ${roofSummary(quote.inputs)}${noSeamsNote(quote.inputs)}`,
            help: `The products and amounts this roof needs, worked out from its size. List is the full price; Price is after the discount.${
              showCost ? ' Cost and Margin are for staff only. Margin is the part of the price left after our cost.' : ''
            }`,
            content: (
              <>
                <AdminQuoteLines lines={quote.lines} totals={quote} showCost={showCost} />
                <BoxSection
                  flush
                  title="Price override"
                  meta={quote.price_override ? `by ${quote.price_override.by}, ${dateTime(quote.price_override.at)}` : 'Replaces the tier; staff only'}
                  help={{
                    what: 'Set your own discount, or a freight price, for this quote only. Freight means shipping by truck, for big orders.',
                    points: [
                      'Your discount replaces every other discount. It is not added on top.',
                      'Saving prices the quote again, with a new offer time. A checkout link already sent stops working.',
                      'Give a reason. Only staff see it. Sales reps can only take off up to the limit set in Pricing.',
                    ],
                  }}
                >
                  {quote.price_override && (
                    <p className="border-b border-adm-line-soft px-3 py-2 text-[12.5px] text-adm-text">
                      {quote.price_override.discountPct != null && `${quote.price_override.discountPct}% off. `}
                      {quote.price_override.freight != null && `Freight ${money(quote.price_override.freight)}. `}
                      <span className="text-adm-muted">{quote.price_override.reason}</span>
                    </p>
                  )}
                  <OverrideForm id={quote.id} current={quote.price_override} disabled={!active} />
                </BoxSection>
              </>
            ),
          },
          {
            id: 'buyer',
            label: 'Buyer',
            icon: <UserRound />,
            title: 'Buyer and account',
            meta: [quote.name, quote.company].filter(Boolean).join(' · '),
            help: 'Who the quote is for and how to reach them (Buyer), and how it is priced and who looks after it at Crazy Seal (Account).',
            content: (
              <BoxColumns>
                <BoxSection flush title="Buyer">
                  <KV
                    rows={[
                      ['Name', quote.name],
                      ['Email', <a key="e" href={`mailto:${quote.email}`} className="text-adm-blue-bright hover:underline">{quote.email}</a>],
                      ['Phone', quote.phone ? <a key="p" href={`tel:${quote.phone}`} className="text-adm-blue-bright hover:underline">{quote.phone}</a> : '—'],
                      ['Company', quote.company || '—'],
                      [
                        <HelpLabel key="r" help="What the buyer said they are, like homeowner, RV owner or contractor.">
                          Role
                        </HelpLabel>,
                        quote.buyer_role || '—',
                      ],
                      [
                        <HelpLabel key="t" help="When the buyer said they plan to buy.">
                          Timeline
                        </HelpLabel>,
                        quote.timeline || '—',
                      ],
                      [
                        'Ship to',
                        quote.ship_to?.street ? [quote.ship_to.street, quote.ship_to.street2, quote.ship_to.city, [quote.ship_to.state, quote.ship_to.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ') : quote.zip || '—',
                      ],
                      ...(quote.notes ? ([['Notes', quote.notes]] as [string, string][]) : []),
                    ]}
                  />
                </BoxSection>
                <BoxSection flush title="Account" help="How this quote is priced, and who looks after it at Crazy Seal.">
                  <KV
                    rows={[
                      ['From', quote.source === 'admin' ? `Staff${quote.created_by_staff ? ` (${quote.created_by_staff})` : ''}` : quote.audience === 'contractor' ? 'Contractor portal' : 'Public builder'],
                      [
                        <HelpLabel key="pa" help="Contractor: their single best contractor discount. Customer: our public prices, with the live offer or a volume discount.">
                          Priced as
                        </HelpLabel>,
                        quote.audience === 'contractor' ? 'Contractor' : 'Customer (public pricing)',
                      ],
                      [
                        'Contractor',
                        contractor ? (
                          <CellLink key="c" href={`/portal/admin/dealers/contractors/${contractor.id}/`}>
                            {contractor.company || [contractor.first_name, contractor.last_name].filter(Boolean).join(' ') || 'Contractor'}
                          </CellLink>
                        ) : (
                          '—'
                        ),
                      ],
                      ...(contractor
                        ? ([
                            [
                              <HelpLabel key="pt" help="Terms: we bill the contractor after they order, so staff make the order. Card: they pay by card at checkout.">
                                Payment
                              </HelpLabel>,
                              contractor.payment_terms === 'terms' ? 'Terms (invoiced)' : 'Card at checkout',
                            ],
                          ] as [ReactNode, ReactNode][])
                        : []),
                      [
                        <HelpLabel key="pj" help="The contractor’s job this quote is for, from their portal. Its stage is in brackets.">
                          Project
                        </HelpLabel>,
                        project ? `${project.name} (${String(project.stage).replace(/_/g, ' ')})` : '—',
                      ],
                      ['Sales rep', rep ?? '—'],
                      [
                        <HelpLabel key="ld" help="A lead is someone who might buy. Quotes for customers also make a lead.">
                          Lead
                        </HelpLabel>,
                        quote.lead_id ? <CellLink key="l" href={`/portal/admin/leads/${quote.lead_id}/`}>Open lead</CellLink> : '—',
                      ],
                    ]}
                  />
                </BoxSection>
              </BoxColumns>
            ),
          },
          {
            id: 'checkout',
            label: 'Checkout',
            icon: <ShoppingCart />,
            title: 'Checkout',
            meta: active ? `Live offer ${expired ? 'ended ' : 'until '}${dateTime(quote.expires_at)}` : QUOTE_STATUS_LABEL[quote.status],
            help: 'Where the quote stands on the way to a paid order, and the staff buttons that move it along.',
            content: (
              <>
                <KV
                  rows={[
                    [
                      <HelpLabel key="lo" help="The price holds until this time. After that, it must be repriced before a new checkout.">
                        Live offer
                      </HelpLabel>,
                      active ? `${expired ? 'ended ' : 'until '}${dateTime(quote.expires_at)}` : '—',
                    ],
                    [
                      <HelpLabel key="mi" help="Details the buyer must give before they can pay. Bigger quotes need a phone number, and the biggest need a ship-to address (amounts set in Pricing).">
                        Missing
                      </HelpLabel>,
                      quote.missing.length ? quote.missing.map((m) => MISSING_LABEL[m]).join(', ') : 'Nothing',
                    ],
                    ['Viewed', quote.viewed_at ? dateTime(quote.viewed_at) : 'Not yet'],
                    [
                      <HelpLabel key="rm" help="When we emailed the buyer that their offer ends soon. This is automatic, once, and only for customer quotes.">
                        Reminder
                      </HelpLabel>,
                      quote.reminder_sent_at ? dateTime(quote.reminder_sent_at) : '—',
                    ],
                    [
                      <HelpLabel key="oa" help="When we priced an ended offer again by ourselves and emailed it to the buyer. This happens once, for customer quotes, only if it is turned on in Pricing.">
                        Offered again
                      </HelpLabel>,
                      quote.reoffered_at ? dateTime(quote.reoffered_at) : '—',
                    ],
                    [
                      <HelpLabel key="co" help="The Shopify invoice link where the buyer pays. “Out of date” means the quote changed after the link was made.">
                        Checkout
                      </HelpLabel>,
                      quote.invoice_url ? (
                        <a key="i" href={quote.invoice_url} target="_blank" rel="noopener noreferrer" className="text-adm-blue-bright hover:underline">
                          Invoice (revision {quote.draft_revision}){quote.draft_revision !== quote.revision ? ', out of date' : ''}
                        </a>
                      ) : (
                        '—'
                      ),
                    ],
                    [
                      <HelpLabel key="or" help="The paid Shopify order for this quote. “Syncing from Shopify” means we have its number but haven’t copied its details yet.">
                        Order
                      </HelpLabel>,
                      order ? (
                        <CellLink key="o" href={`/portal/admin/orders/${order.legacy_resource_id}/`}>
                          {order.name}
                          {order.total_price != null ? ` · ${money(Number(order.total_price))}` : ''}
                        </CellLink>
                      ) : quote.shopify_order_id ? (
                        'Syncing from Shopify'
                      ) : (
                        '—'
                      ),
                    ],
                    ...(quote.lost_reason ? ([['Lost because', quote.lost_reason]] as [string, string][]) : []),
                  ]}
                />
                <QuoteStaffActions id={quote.id} status={quote.status} hasOrder={Boolean(quote.shopify_order_id)} handoff={quote.handoff} stuckDraft={quote.status !== 'ordered' && quote.shopify_draft_order_id && !quote.invoice_url ? quote.shopify_draft_order_id : null} />
              </>
            ),
          },
          {
            id: 'history',
            label: 'History',
            icon: <History />,
            count: events.length,
            title: 'History',
            meta: `${events.length} ${events.length === 1 ? 'event' : 'events'}, newest first`,
            help: {
              what: 'Everything that happened to this quote, newest first: prices, emails, checkouts, orders and notes.',
              points: [
                'Add a note for other staff here. The buyer never sees notes.',
                'A red “duplicate order” line means the buyer may have paid twice. Check it in Shopify.',
              ],
            },
            content: (
              <>
                <QuoteNoteForm id={quote.id} />
                <ul className="divide-y divide-adm-line-soft">
                  {events.map((e) => (
                    <li key={e.id} className="flex gap-2 px-3 py-2 text-[12.5px]">
                      <span className="w-28 shrink-0 text-[11.5px] text-adm-muted">{dateTime(e.at)}</span>
                      <span className="min-w-0 flex-1">
                        <Badge tone={EVENT_TONE[e.kind] ?? 'neutral'}>{e.kind.replace(/_/g, ' ')}</Badge> <span className="text-adm-text">{e.summary}</span>
                        {e.actor && <span className="block text-[11px] text-adm-muted">{e.actor}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ),
          },
        ]}
      >
        {/* Calls, notes and follow-ups staff logged about it (Curtis Live), under every tab. */}
        <StaffNotesPanel type="quote" id={quote.id} section />
      </PageBox>
    </>
  )
}
