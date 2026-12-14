import type { Metadata } from 'next'
import { sweepEndedCheckoutsSoon } from '@/lib/quotes/checkout'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, ArrowRight, BadgePercent, CircleAlert, Clock, FolderKanban, MapPin, Pencil, Truck, Wallet, type LucideIcon } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { requirePortal } from '@/lib/contractor/guard'
import { can } from '@/lib/contractor/roles'
import { getContractorViewer } from '@/lib/contractor/viewer'
import { dateLong, dateTime } from '@/lib/portal/admin/format'
import { roofSummary, shippingCopy } from '@/lib/pricing/engine'
import { discountLabel, MISSING_LABEL, stripCosts, usd } from '@/lib/pricing/types'
import { listQuoteEvents } from '@/lib/quotes/events'
import { deleteLock, editLock, termsOrderRequested } from '@/lib/quotes/locks'
import { getPortalQuote, projectNamesFor, proposalPrefill } from '@/lib/quotes/portal'
import { normalizeProposal } from '@/lib/quotes/proposal'
import { isExpired } from '@/lib/quotes/types'
import { earlyRefreshTotal, lockedSincePriced } from '@/lib/onboarding/requote'
import { DeleteQuoteButton } from '@/components/quotes/DeleteQuote'
import { OfferCountdown } from '@/components/quotes/OfferCountdown'
import { PortalQuoteActions } from '@/components/quotes/PortalQuoteActions'
import { QuoteTimeline } from '@/components/quotes/PortalQuoteParts'
import { ProposalEditor } from '@/components/quotes/ProposalEditor'
import { ProposalSheet, SheetNote } from '@/components/quotes/ProposalSheet'
import { portalDiscountName, PRICE_EXPIRED_LABEL, QUOTE_STATUS_HELP, QUOTE_TOTAL_HELP, quoteStatusPill } from '@/components/quotes/portal-quote-rows'
import { HelpLabel, InfoTip, Panel, PanelTitle, StatusPill, ViewHeader, type Help } from '@/components/portal/ui'
import { portalGhostButton } from '@/components/portal/portal-styles'

type Params = Promise<{ id: string }>

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const viewer = await getContractorViewer()
  const quote = viewer ? await getPortalQuote(viewer, (await params).id) : null
  return { title: quote ? `Quote ${quote.number}` : 'Quote' }
}

/** Events a contractor sees (not staff notes or follow-up mechanics). */
const SHOWN = new Set(['created', 'priced', 'checkout', 'handoff', 'ordered', 'duplicate_order', 'lost', 'cancelled'])

function Fact({ icon: Icon, label, children, warn = false, help }: { icon: LucideIcon; label: string; children: React.ReactNode; warn?: boolean; help?: Help }) {
  return (
    <div className="flex items-start gap-3 px-4 py-3">
      <span
        className={twMerge(
          'mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg ring-1',
          warn ? 'bg-[rgba(255,106,61,0.12)] text-[#ff8a66] ring-[rgba(255,106,61,0.25)]' : 'bg-white/[0.05] text-[var(--p-accent)] ring-white/10',
        )}
      >
        <Icon className="h-3.5 w-3.5" />
      </span>
      <div className="min-w-0 flex-1">
        <dt className="text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--p-muted)]">{help ? <HelpLabel help={help}>{label}</HelpLabel> : label}</dt>
        <dd className={twMerge('mt-0.5 text-sm', warn ? 'text-[#ffb199]' : 'text-[var(--p-ink)]')}>{children}</dd>
      </div>
    </div>
  )
}

/**
 * One materials quote, laid out like Thermo's builder: the "Material
 * proposal" document (the full price less the quote's discount, and how
 * long the price is held; once it ends, "Refresh my price") with the
 * contractor's proposal to their customer under it, and a side panel with
 * the status, price, shipping, what's missing, "Place order"
 * (orders.create) and the history. Roles that order but don't sell
 * (operations) can open it from the project to order. Roles that make
 * quotes (quotes.create) can reopen it in the builder ("Edit quote") or
 * delete it, unless locks.ts says it's past that.
 */
export default async function PortalQuotePage({ params }: { params: Params }) {
  const viewer = await requirePortal()
  // After the sign-in (or the quote) is read, so the page is a request-time one: closes ended
  // offers' checkouts after this response, at most once a minute per server.
  sweepEndedCheckoutsSoon()
  if (!can(viewer, 'quotes.view') && !can(viewer, 'orders.create')) notFound()
  const quote = await getPortalQuote(viewer, (await params).id)
  if (!quote) notFound()

  const seesQuotes = can(viewer, 'quotes.view')
  const [events, projects, prefill] = await Promise.all([
    listQuoteEvents(quote.id, 50),
    projectNamesFor(viewer, quote.project_id ? [quote.project_id] : []),
    seesQuotes && !quote.proposal ? proposalPrefill(viewer, quote) : undefined,
  ])
  const proposal = normalizeProposal(quote.proposal, quote.inputs, prefill)
  const projectName = quote.project_id ? projects.get(quote.project_id) : null
  const now = new Date().getTime()
  const expired = isExpired(quote, now)
  const active = quote.status === 'open' || quote.status === 'checkout'
  const canEdit = can(viewer, 'quotes.create')
  const canOrder = can(viewer, 'orders.create')
  const terms = viewer.contractor.payment_terms === 'terms'
  const termsOrder = events.find((e) => e.kind === 'handoff' && (e.data as { request?: string } | null)?.request === 'terms_order')
  const termsOrdered = termsOrderRequested(events)
  const canChange = canEdit && !editLock(quote, termsOrdered)
  // Priced while a discount waited for Qualified, and they're Qualified now: offer the refresh before the hold ends,
  // only when it lowers the price (as refreshPortalQuote requires).
  const refreshTo = active && !expired && canChange && (await lockedSincePriced(quote, events)) ? await earlyRefreshTotal(quote) : null
  const unlocked = refreshTo != null
  const canDelete = canEdit && !deleteLock(quote, termsOrdered)
  const shipTo = quote.ship_to?.street ? [quote.ship_to.street, quote.ship_to.city, [quote.ship_to.state, quote.ship_to.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ') : null
  const place = [quote.ship_to?.city, quote.ship_to?.state].filter(Boolean).join(', ')
  const { pill, label: pillLabel } = quoteStatusPill(quote, now)
  // Only what the document shows: never the quote row itself (it carries costs).
  const totals = {
    subtotal_full: quote.subtotal_full,
    discount_pct: quote.discount_pct,
    discount_total: quote.discount_total,
    tier_name: portalDiscountName(quote.tier_name),
    shipping: quote.shipping,
    shipping_total: quote.shipping_total,
    total: quote.total,
  }

  return (
    <>
      <Link
        href={projectName ? `/portal/projects/${quote.project_id}/` : '/portal/quotes/'}
        className="group mb-4 inline-flex items-center gap-1.5 text-sm text-[var(--p-muted)] transition hover:text-[var(--p-ink)]"
      >
        <ArrowLeft className="h-4 w-4 transition group-hover:-translate-x-0.5" /> {projectName ?? 'All quotes'}
      </Link>
      <ViewHeader
        kicker={`Material quote · revision ${quote.revision}`}
        title={quote.number}
        description={roofSummary(quote.inputs)}
        helpLabel="this quote"
        help={{
          what: 'One price quote from Crazy Seal for the materials on this roof. The revision number goes up each time it is priced again.',
          points: [
            'The white sheet lists each product, how many you need, and your price.',
            canOrder ? 'Order the materials from the box on the right.' : 'Your owner, an admin or someone allowed to order can order from the box on the right.',
            ...(seesQuotes ? ['Below it, build the proposal you give your customer, with your markup and labor.'] : []),
            ...(canChange ? ['Edit quote changes the roof or ship-to, and prices it again.'] : []),
          ],
        }}
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-0.5">
            <StatusPill status={pill} label={pillLabel} />
            <InfoTip label="Status" help={QUOTE_STATUS_HELP} size="xs" />
          </span>
          {canChange && (
            <span className="inline-flex items-center gap-0.5">
              <Link href={`/portal/quotes/${quote.id}/edit/`} className={portalGhostButton}>
                <Pencil className="h-4 w-4" /> Edit quote
              </Link>
              <InfoTip
                label="Edit quote"
                help={{
                  what: 'Change this quote’s roof, ship-to, notes or project in the quote builder.',
                  points: [
                    'Saving prices it again at today’s prices, as the next revision.',
                    'The new price is held again for a set time, starting from the save.',
                    'If checkout is open for this quote, its payment link stops working.',
                  ],
                }}
              />
            </span>
          )}
        </div>
      </ViewHeader>

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 xl:grid-cols-[minmax(0,1.1fr)_minmax(340px,0.9fr)]">
        <div className="grid min-w-0 content-start gap-5">
          <ProposalSheet
            brandName={viewer.contractorName}
            preparedFor={projectName ?? quote.proposal?.customerName ?? 'Materials for this roof'}
            subtitle={roofSummary(quote.inputs) + (place ? ` · ships to ${place}` : '')}
            meta={[`Ref. ${quote.number}`, `Priced ${dateLong(quote.priced_at)}`]}
            lines={stripCosts(quote.lines)}
            totals={totals}
            offer={
              active && !expired ? (
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <Clock className="h-3.5 w-3.5" />
                  <OfferCountdown expiresAt={quote.expires_at} serverNow={now} refreshOnExpire prefix="Price held for" endedText={PRICE_EXPIRED_LABEL} />
                </span>
              ) : null
            }
            notices={
              active && expired ? (
                <SheetNote tone="warn" icon={<Clock className="h-3.5 w-3.5" />}>
                  This price was held until {dateTime(quote.expires_at)}.{' '}
                  {canEdit ? 'Refresh my price to order at today’s prices. The new price is held for a set time again.' : 'Whoever made the quote can refresh it at today’s prices.'}
                </SheetNote>
              ) : null
            }
          />
        </div>

        <div className="grid min-w-0 content-start gap-5">
          <Panel delay={0.06} className="overflow-hidden">
            <div aria-hidden="true" className="pointer-events-none absolute -right-10 -top-12 h-36 w-36 rounded-full bg-[var(--p-primary)] opacity-20 blur-3xl" />
            <div className="relative flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[var(--p-muted)]">Order</p>
                <p className="mt-1 text-lg font-bold text-[var(--p-ink)]">{quote.status === 'ordered' ? 'Ordered' : active ? 'Ready when you are' : 'Closed'}</p>
              </div>
              <div className="text-right">
                <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[var(--p-muted)]">
                  <HelpLabel help={QUOTE_TOTAL_HELP}>Total</HelpLabel>
                </p>
                <p className="mt-1 text-2xl font-black tabular-nums text-[var(--p-ink)] md:text-3xl">{usd(quote.total)}</p>
              </div>
            </div>

            <dl className="relative mt-5 divide-y divide-[var(--p-line)] overflow-hidden rounded-2xl border border-[var(--p-line)] bg-black/15">
              <Fact
                icon={BadgePercent}
                label="Your price"
                help="How much you save off Crazy Seal’s full price. You get the one biggest discount you qualify for (like a sale, your number of orders, or your price level); discounts don’t add together."
              >
                {quote.discount_pct > 0 ? `${discountLabel(totals.tier_name, quote.discount_pct)} off the full ${usd(quote.subtotal_full)}` : 'Full price'}
              </Fact>
              <Fact
                icon={Truck}
                label="Shipping"
                help="Smaller orders pay shipping at checkout, mid-size orders ship free, and big orders go by freight truck. For freight, Crazy Seal works out the cost for you."
              >
                {quote.shipping_total != null && quote.shipping_total > 0 ? `Freight ${usd(quote.shipping_total)}` : shippingCopy(quote)}
              </Fact>
              {active && (
                <Fact
                  icon={Clock}
                  label="Price held until"
                  warn={expired}
                  help={
                    canEdit
                      ? 'How long Crazy Seal holds this price. Order before it runs out. After that, tap Refresh my price to price it again at today’s prices, which may be higher or lower.'
                      : 'How long Crazy Seal holds this price. Order before it runs out. After that, whoever made the quote can price it again at today’s prices.'
                  }
                >
                  {dateTime(quote.expires_at)}
                  <OfferCountdown
                    expiresAt={quote.expires_at}
                    serverNow={now}
                    refreshOnExpire
                    prefix="Ends in"
                    endedText={PRICE_EXPIRED_LABEL}
                    className={twMerge('block text-xs tabular-nums', !expired && 'text-[var(--p-muted)]')}
                  />
                </Fact>
              )}
              {shipTo && (
                <Fact icon={MapPin} label="Ship to">
                  {shipTo}
                </Fact>
              )}
              {active && quote.missing.length > 0 && (
                <Fact icon={CircleAlert} label="Still needed" warn help="You can’t order until this is added. Bigger orders need a phone number and a full ship-to address for the delivery.">
                  {quote.missing.map((m) => MISSING_LABEL[m]).join(' and ')}
                </Fact>
              )}
              {terms && (
                <Fact icon={Wallet} label="Payment" help="Your company pays Crazy Seal by bill (invoice), not online. When you place the order, Crazy Seal checks it and sends you the bill.">
                  On terms: Crazy Seal will invoice you
                </Fact>
              )}
            </dl>

            {/* #order: Leads & quotes' Order and Refresh price buttons land here. */}
            <div id="order" className="relative mt-5 scroll-mt-24">
              <PortalQuoteActions
                quoteId={quote.id}
                status={quote.status}
                missing={quote.missing}
                handoff={quote.handoff}
                expired={expired}
                terms={terms}
                canOrder={canOrder}
                canEdit={canEdit}
                phone={quote.phone}
                shipTo={quote.ship_to}
                invoiceUrl={quote.draft_revision === quote.revision && !expired ? quote.invoice_url : null}
                orderRequestedAt={termsOrder?.at ?? null}
                unlocked={unlocked}
                refreshTo={refreshTo}
              />
            </div>
            {canDelete && (
              <div className="relative mt-4 flex items-center justify-center gap-0.5 border-t border-[var(--p-line)] pt-3">
                <DeleteQuoteButton quoteId={quote.id} number={quote.number} summary={roofSummary(quote.inputs)} total={quote.total} />
                <InfoTip
                  label="Delete quote"
                  size="xs"
                  help="Removes this quote for your whole team, with its customer proposal and history. It asks you first, and it can’t be undone."
                />
              </div>
            )}
          </Panel>

          {projectName && (
            <Panel delay={0.1} className="!p-0">
              <Link href={`/portal/projects/${quote.project_id}/`} className="group flex items-center gap-3 rounded-3xl px-5 py-4 transition hover:bg-white/[0.03]">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--p-primary)] bg-[image:var(--p-primary-grad)] text-[var(--p-primary-ink)] shadow-[var(--p-glow)]">
                  <FolderKanban className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--p-muted)]">Project</span>
                  <span className="block truncate text-sm font-semibold text-[var(--p-ink)]">{projectName}</span>
                </span>
                <ArrowRight className="h-4 w-4 text-[var(--p-muted)] transition group-hover:translate-x-0.5 group-hover:text-[var(--p-ink)]" />
              </Link>
            </Panel>
          )}

          <Panel delay={0.14}>
            <PanelTitle help="What happened to this quote, newest first: made, priced again, checkout opened or closed, handed to Crazy Seal’s team, or ordered. A green dot is the newest step or an order; an orange dot means it was closed.">
              History
            </PanelTitle>
            <QuoteTimeline
              events={events
                .filter((e) => SHOWN.has(e.kind))
                .map((e) => ({ id: e.id, summary: e.summary, when: dateTime(e.at), actor: e.actor, kind: String(e.kind) }))}
            />
          </Panel>
        </div>
      </div>

      {seesQuotes && (
        <Panel delay={0.12} className="mt-5">
          <PanelTitle
            help={{
              what: 'Your price to your customer for the whole job: the Crazy Seal materials with your markup, plus your labor. Save it, then open the PDF to print or send.',
              points: [
                'Your customer never sees what Crazy Seal charges you, or your markup.',
                'Nothing is sent from here. You give the PDF to your customer yourself.',
                'Saving it doesn’t change your Crazy Seal quote or order anything.',
                'The PDF keeps the prices you saved, even if the quote is priced again later.',
              ],
            }}
          >
            Proposal to your customer
          </PanelTitle>
          <ProposalEditor
            quoteId={quote.id}
            lines={stripCosts(quote.lines)}
            freight={quote.shipping_total ?? 0}
            proposal={proposal}
            saved={Boolean(quote.proposal)}
            canEdit={canEdit}
          />
        </Panel>
      )}
    </>
  )
}
