import { ArrowRight, CheckCircle2, ShieldCheck } from 'lucide-react'
import { Container } from '@/lib/design-system'
import { BuyerQuoteActions } from '@/components/quotes/BuyerQuoteActions'
import { OfferCountdown } from '@/components/quotes/OfferCountdown'
import { HoursSeal } from '@/components/quotes/PriceLock'
import { PrintButton } from '@/components/quotes/PrintButton'
import { QuoteLines } from '@/components/quotes/QuoteLines'
import { roofSummary } from '@/lib/pricing/engine'
import { discountLabel, stripCosts } from '@/lib/pricing/types'
import { SUPPORT_PHONE, SUPPORT_PHONE_TEL } from '@/lib/pro/config'
import { isExpired, QUOTE_STATUS_LABEL, type QuoteRow } from '@/lib/quotes/types'

const dateFmt = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York', timeZoneName: 'short' })

/**
 * The buyer's quote page (/quote/<token>/), drawn from the quote: the price
 * lock first and loudest (the price holds until expires_at, `hours` (72)
 * after pricing, with a live countdown; after that "Refresh my price" locks a
 * new one), then the materials and the full price with the live offer taken
 * off, and how to order: through a sales rep, there is no checkout on the
 * site. `saved` ('email' or 'rep', from the builder) says the quote was
 * emailed, and that a rep will call. A contractor's quote is ordered from
 * their portal, or, when Crazy Seal staff sent them an invoice (a contractor
 * who called in), paid here.
 */
export function BuyerQuoteView({ quote, now, hours, saved }: { quote: QuoteRow; now: number; hours: number; saved?: string }) {
  const expired = isExpired(quote, now)
  const active = quote.status === 'open' || quote.status === 'checkout'
  const until = dateFmt.format(new Date(quote.expires_at))
  const contractor = quote.audience === 'contractor'
  // A quote Crazy Seal staff made and sent with an invoice (a contractor who called in): payable here.
  // A contractor's own portal quote is ordered in the portal, where ordering follows the team's roles.
  const staffInvoice = contractor && quote.source === 'admin' && active && !expired && quote.status === 'checkout' && Boolean(quote.invoice_url)

  return (
    <Container size="lg" className="py-8 sm:py-12">
      <div className="mx-auto grid max-w-5xl grid-cols-[minmax(0,1fr)] gap-5">
        {saved && active && !contractor && (
          <div role="status" className="flex items-start gap-3 rounded-2xl bg-accent/[0.08] px-4 py-3.5 ring-1 ring-accent/30">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-accent-dark" />
            <p className="text-sm text-gray-800">
              <strong className="text-primary">Your quote is saved.</strong> We emailed it to <span className="font-semibold [overflow-wrap:anywhere]">{quote.email}</span>
              {saved === 'rep' && quote.handoff === 'specialist' ? ', and a sales rep will call you to help you order.' : '. Bookmark this page to come back to it.'}
            </p>
          </div>
        )}

        {active && (
          <section
            className={`relative overflow-hidden rounded-3xl p-5 shadow-[0_30px_60px_-30px_rgb(0_32_67/0.45)] ring-1 sm:p-6 ${
              expired ? 'bg-gradient-to-br from-red-50 to-white ring-red-200' : 'bg-gradient-to-br from-primary to-primary-dark ring-white/10'
            }`}
          >
            <div className="flex flex-col items-center gap-4 text-center sm:flex-row sm:text-left">
              <HoursSeal hours={hours} size="lg" tone={expired ? 'red' : 'gold'} />
              <div className="min-w-0 flex-1">
                <p className={`text-[11px] font-extrabold uppercase tracking-[0.2em] ${expired ? 'text-red-700' : 'text-[#ffd95a]'}`}>
                  {expired ? 'Price lock ended' : `${hours}-hour price lock`}
                  {!expired && quote.discount_pct > 0 ? ` · ${discountLabel(quote.tier_name, quote.discount_pct)} off` : ''}
                </p>
                <h1 className={`mt-1 text-2xl font-extrabold tracking-tight sm:text-3xl ${expired ? 'text-red-800' : 'text-white'}`}>
                  {expired ? 'This quote’s price has expired' : `Your price is locked for ${hours} hours`}
                </h1>
                <p className={`mt-1 text-sm ${expired ? 'text-gray-600' : 'text-white/75'}`}>
                  {expired
                    ? `It ended ${until}. ${contractor ? 'Refresh it from your contractor portal' : 'Refresh it'} for today’s price, locked for another ${hours} hours.`
                    : `Held until ${until}. ${contractor ? 'Order from your contractor portal' : 'Order through your sales rep'} before then to keep this price.`}
                </p>
              </div>
              {!expired && (
                <div className="shrink-0 rounded-2xl bg-white/10 px-4 py-3 text-center ring-1 ring-white/15">
                  <p className="text-[10.5px] font-bold uppercase tracking-[0.18em] text-white/60">Time left</p>
                  <p className="mt-0.5 text-2xl font-black tabular-nums text-white font-[family-name:var(--font-display)] sm:text-[1.7rem]">
                    <OfferCountdown expiresAt={quote.expires_at} serverNow={now} refreshOnExpire prefix="" endedText="0h 00m 00s" />
                  </p>
                </div>
              )}
            </div>
          </section>
        )}

        <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
          <section className="rounded-3xl bg-white p-5 shadow-[0_30px_60px_-30px_rgb(0_32_67/0.35)] ring-1 ring-black/5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-accent">Crazy Seal quote {quote.number}</p>
                <p className="mt-1 text-2xl font-extrabold tracking-tight text-primary sm:text-3xl">Your kit</p>
                <p className="mt-1 text-sm text-gray-500">{roofSummary(quote.inputs)}</p>
              </div>
              <PrintButton className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-gray-200 px-3 py-1.5 text-[12.5px] font-semibold text-primary hover:border-accent/50 print:hidden" />
            </div>
            <div className="mt-5">
              <QuoteLines lines={stripCosts(quote.lines)} totals={quote} theme="light" noCheckout={!contractor} />
            </div>
          </section>

          <aside className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4">
            <section className="rounded-3xl bg-white p-5 shadow-[0_30px_60px_-30px_rgb(0_32_67/0.35)] ring-1 ring-black/5">
              <p className="text-sm text-gray-500">Prepared for</p>
              <p className="font-semibold text-gray-900 [overflow-wrap:anywhere]">{quote.name}</p>
              <p className="mb-4 text-sm text-gray-500 [overflow-wrap:anywhere]">{quote.email}</p>
              {!active && <p className="mb-4 text-[13px] font-semibold text-gray-700">{QUOTE_STATUS_LABEL[quote.status]}</p>}
              {contractor ? (
                // Contractor quotes are ordered from the contractor portal, where ordering follows the team's
                // roles; an invoice Crazy Seal staff sent (a contractor who called in) can be paid here too.
                <div className="space-y-2.5">
                  {staffInvoice && (
                    <>
                      <p className="rounded-xl bg-accent/[0.08] px-4 py-3 text-sm text-gray-700">Your sales rep sent your invoice. Pay it before your price lock ends.</p>
                      <a
                        href={quote.invoice_url!}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-gradient-to-b from-accent-light to-accent px-5 py-3 text-sm font-bold text-white shadow-[0_8px_22px_-8px_rgba(91,164,17,0.7)] transition hover:-translate-y-0.5"
                      >
                        Pay my invoice <ArrowRight className="h-4 w-4" />
                      </a>
                    </>
                  )}
                  <a href={`/portal/quotes/${quote.id}/`} className="inline-flex w-full items-center justify-center rounded-full bg-primary px-4 py-2.5 text-sm font-semibold text-white hover:brightness-110">
                    {staffInvoice ? 'Or order from your contractor portal' : 'Order from your contractor portal'}
                  </a>
                </div>
              ) : (
                <BuyerQuoteActions
                  token={quote.token}
                  status={quote.status}
                  handoff={quote.handoff}
                  expired={expired}
                  phone={quote.phone}
                  invoiceUrl={quote.status === 'checkout' ? quote.invoice_url : null}
                />
              )}
            </section>
            <p className="flex items-start gap-2 px-2 text-[12.5px] text-gray-500">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
              <span>
                Questions about coverage, colors or installing it? Call{' '}
                <a href={`tel:${SUPPORT_PHONE_TEL}`} className="font-semibold text-primary">
                  {SUPPORT_PHONE}
                </a>
              </span>
            </p>
          </aside>
        </div>
      </div>
    </Container>
  )
}
