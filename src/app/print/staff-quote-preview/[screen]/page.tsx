import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { isLocalQuotePreview } from '@/lib/pricing/builder-live'
import { loadPricing } from '@/lib/pricing/load'
import type { RoofInputs } from '@/lib/pricing/types'
import { adminClientPricing, type AdminQuoteContractorContext } from '@/lib/quotes/admin-builder'
import type { QuoteCustomerHit } from '@/lib/quotes/customer-search'
import type { MyDay } from '@/lib/quotes/my-day'
import { quoteSendState } from '@/lib/quotes/send-state'
import type { QuoteEventRow, QuoteRow } from '@/lib/quotes/types'
import { AdminShell } from '@/components/portal/admin/AdminShell'
import { PageHeader } from '@/components/portal/admin/ui'
import { QuoteSendPanel } from '@/components/quotes/admin/QuoteSendPanel'
import { StaffViewNotice } from '@/components/portal/admin/StaffViewNotice'
import { StaffQuoteBuilder } from '@/components/quotes/admin/StaffQuoteBuilder'
import { YourDayView } from '@/components/quotes/admin/YourDayView'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = { title: 'Staff quote preview', robots: { index: false, follow: false, nocache: true } }

/**
 * The sales rep's screens with made-up people and quotes, for looking at
 * them on a developer's machine without signing in or touching anything:
 * only under `next dev` with QUOTE_MODE_PREVIEW=1 (a 404 everywhere else,
 * production included), like /quote/sample/. Prices are read from the price
 * book and the Shopify catalog; nothing is written, emailed or made in
 * Shopify (the builder's Send only shows what would happen). Under /print/
 * so the site's header and analytics stay off it.
 *
 *   /print/staff-quote-preview/new/       the builder (?contractor=1 opens on a contractor)
 *   /print/staff-quote-preview/edit/      the builder on a saved quote (Edit)
 *   /print/staff-quote-preview/quote/     a quote page's "With the customer" card, in its states
 *   /print/staff-quote-preview/today/     Your day
 *   /print/staff-quote-preview/viewing-as/  the page a Developer viewing as a rep lands on after pressing Save
 * Add ?theme=dark for the admin's dark theme, ?viewing=1 for the bar a Developer sees while viewing as Amber
 * (?viewing=ended: the bar for a view that has ended but is still in the browser).
 */

const SECTIONS = ['today', 'orders', 'customers', 'leads', 'sales_reps', 'quotes', 'view_as'] as const
const HOUR = 3_600_000

export default async function StaffQuotePreviewPage({ params, searchParams }: { params: Promise<{ screen: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  if (!isLocalQuotePreview()) notFound()
  const { screen } = await params
  const sp = await searchParams
  if (!['new', 'edit', 'quote', 'today', 'viewing-as'].includes(screen)) notFound()
  const ctx = await loadPricing()
  const now = new Date().getTime()
  const iso = (h: number) => new Date(now + h * HOUR).toISOString()

  const contractor: AdminQuoteContractorContext = {
    contractor: {
      id: '00000000-0000-4000-8000-000000000001',
      name: 'Roadside RV Repair',
      contact: 'Chase Stiver',
      company: 'Roadside RV Repair',
      email: 'chase@roadsiderv.example',
      phone: '205-555-0101',
      city: 'Alabaster',
      state: 'AL',
      zip: '35007',
      paymentTerms: 'card',
      repName: 'Amber',
      orderCount: 12,
      priceLabel: 'their best contractor discount',
      projects: [],
    },
    pricing: adminClientPricing(ctx, { audience: 'contractor', contractorTierId: null, paymentTerms: 'card', orderCount: 12 }, false),
  }
  const hits: QuoteCustomerHit[] = [
    {
      key: 'e:dana@example.com',
      name: 'Dana Lopez',
      company: 'Lopez Storage',
      email: 'dana@example.com',
      phone: '813-555-0199',
      shipTo: { name: 'Dana Lopez', company: 'Lopez Storage', street: '12 Bay St', street2: null, city: 'Tampa', state: 'FL', zip: '33601' },
      customer: { shopifyId: 'gid://shopify/Customer/1', legacyId: '1', orders: 3, spent: 2140, isDealer: false },
      contractor: null,
      quotes: { count: 2, lastId: 'q1', lastNumber: 'Q-1038', lastTotal: 1499.4, lastStatus: 'ordered', lastAt: iso(-24 * 20) },
    },
    {
      key: 'e:chase@roadsiderv.example',
      name: 'Chase Stiver',
      company: 'Roadside RV Repair',
      email: 'chase@roadsiderv.example',
      phone: '205-555-0101',
      shipTo: null,
      customer: null,
      contractor: { id: contractor.contractor.id, place: 'Alabaster, AL', mine: true },
      quotes: null,
    },
    {
      key: 'e:pat@example.com',
      name: 'Pat Camper',
      company: null,
      email: 'pat@example.com',
      phone: '205-555-0188',
      shipTo: null,
      customer: null,
      contractor: null,
      quotes: { count: 1, lastId: 'q2', lastNumber: 'Q-1040', lastTotal: 612, lastStatus: 'open', lastAt: iso(-30) },
    },
  ]
  const demo = { hits, contractor, quoteHref: '/print/staff-quote-preview/quote/' }
  const publicPricing = adminClientPricing(ctx, { audience: 'public' }, false)

  const roof: RoofInputs = { application: 'rv', installMethod: 'over-existing', sqft: null, rvLengthFt: 32, seamsFt: 0, color: 'White' }
  const quote = (id: string, extra: Partial<QuoteRow>): QuoteRow =>
    ({
      id, number: `Q-${1040 + id.length}`, token: 'a'.repeat(32), audience: 'public', source: 'admin', status: 'checkout', revision: 1, inputs: roof, lines: [], name: 'Dana Lopez', email: 'dana@example.com', company: null,
      total: 1499.4, subtotal_full: 1655, discount_pct: 10, discount_total: 155.6, shipping: 'free', shipping_total: 0, expires_at: iso(60), priced_at: iso(-12), created_at: iso(-12), viewed_at: null, ordered_at: null, lead_id: null,
      ...extra,
    }) as QuoteRow
  const sentEvent = (q: QuoteRow, h: number): Pick<QuoteEventRow, 'kind' | 'at' | 'summary' | 'data' | 'actor'> => ({ kind: 'sent', at: iso(h), summary: 'Emailed', data: { to: q.email, pay_link: true }, actor: 'Amber Zep (Crazy Seal)' })

  let body: React.ReactNode
  if (screen === 'new' || screen === 'edit') {
    body = (
      <StaffQuoteBuilder
        publicPricing={publicPricing}
        showCost={false}
        hours={ctx.settings.offer_hours}
        canSearchCustomers
        repMaxDiscountPct={15}
        initial={screen === 'new' && sp.contractor ? contractor : null}
        myRepName="Amber"
        blocked={null}
        demo={demo}
        editing={
          screen === 'edit'
            ? {
                id: 'preview', number: 'Q-1042', revision: 1, audience: 'public',
                buyer: { name: 'Dana Lopez', email: 'dana@example.com', phone: '813-555-0199', company: 'Lopez Storage' },
                inputs: roof, shipTo: null, notes: '', staffPrice: null, link: '/quote/sample/?state=open', payUrl: 'https://crazy-seal.myshopify.com/00000/invoices/preview', expiresAt: iso(30),
              }
            : null
        }
      />
    )
  } else if (screen === 'quote') {
    const fresh = quote('a', { status: 'open' })
    const opened = quote('bb', { viewed_at: iso(-2), expires_at: iso(9) })
    const ordered = quote('ccc', { status: 'ordered', viewed_at: iso(-30), ordered_at: iso(-3) })
    const ended = quote('dddd', { viewed_at: iso(-50), expires_at: iso(-4), created_at: iso(-80) })
    const panel = (q: QuoteRow, events: Pick<QuoteEventRow, 'kind' | 'at' | 'summary' | 'data' | 'actor'>[], extra: { payUrl?: string | null; order?: { name: string; href: string | null } | null } = {}) => (
      <div className="mb-3">
        <QuoteSendPanel
          id={q.id}
          createdAt={q.created_at}
          expiresAt={q.expires_at}
          now={now}
          state={quoteSendState(q, events, now)}
          link="/quote/sample/?state=open"
          payUrl={extra.payUrl ?? null}
          order={extra.order ?? null}
          canEdit={q.status !== 'ordered'}
          active={q.status === 'open' || q.status === 'checkout'}
          justSaved={null}
          demo
        />
      </div>
    )
    body = (
      <>
        <PageHeader title="Quote page: “With the customer”" description="The card at the top of a quote’s page, in four states: saved but not sent, sent and opened with the lock ending soon, sent with the lock ended (Reprice and send), and ordered." />
        {panel(fresh, [])}
        {panel(opened, [sentEvent(opened, -10)], { payUrl: 'https://crazy-seal.myshopify.com/00000/invoices/preview' })}
        {panel(ended, [sentEvent(ended, -78)], { payUrl: null })}
        {panel(ordered, [sentEvent(ordered, -40), { kind: 'order_confirmation', at: iso(-3), summary: 'Order confirmation', data: {}, actor: 'Order confirmation' }], { order: { name: '#1042 · $1,499.40', href: '/print/staff-quote-preview/quote/' } })}
      </>
    )
  } else if (screen === 'viewing-as') {
    body = <StaffViewNotice name="Amber Zep" role="Sales rep" refused home="/print/staff-quote-preview/today/?viewing=1" />
  } else {
    const expiring = [quote('d', { name: 'Ruth Carter', company: 'Carter Camping LLC', expires_at: iso(5), viewed_at: iso(-20) })]
    const open = [quote('ee', { name: 'Pat Camper', total: 612 }), quote('fff', { name: 'Hank Hill', status: 'open', total: 3420.5 })]
    const orderedList = [quote('gggg', { status: 'ordered', name: 'Dana Lopez', company: 'Lopez Storage', ordered_at: iso(-26) })]
    const day: MyDay = {
      expiring,
      open,
      ordered: orderedList,
      openTotal: [...expiring, ...open].reduce((n, q) => n + q.total, 0),
      orderedTotal: 1499.4,
      leads: [
        { id: 'l1', created_at: iso(-3), name: 'Sam Rivera', email: 'sam@example.com', phone: '813-555-0144', status: 'new', project_type: 'RV', message: null },
        { id: 'l2', created_at: iso(-50), name: 'Lee Owner', email: 'lee.owner@example.com', phone: null, status: 'contacted', project_type: 'Commercial', message: null },
      ],
      leadsBy: 'owner',
    }
    const states = Object.fromEntries(
      [...expiring, ...open, ...orderedList].map((q, i) => [q.id, quoteSendState(q, i === 2 ? [] : [sentEvent(q, -20)], now)]),
    )
    body = <YourDayView greeting="Good morning" first="Amber" today="Tuesday, December 8" now={now} day={day} states={states} canLeads unlinkedRep={false} />
  }

  return (
    <AdminShell
      admin={{ name: 'Amber Zep', email: 'amber@crazyseal.com', role: 'sales_rep' }}
      sections={[...SECTIONS]}
      badges={{ openOrders: 4, newApplications: 0, newTickets: 0, myTickets: 0 }}
      sync={{ lastSyncedAt: iso(-0.2), error: null }}
      activity={{ toShip: { count: 0, oldest: null }, latest: [], applications: { count: 0, latest: [] }, sync: { lastSyncedAt: iso(-0.2), when: 'just now', error: null, ordersInHistory: 0 } }}
      railOpen={false}
      navCollapsed={null}
      theme={sp.theme === 'dark' ? 'dark' : 'light'}
      // Made-up people: Crazy Curtis stays off here (his button opens the plain ticket form, which a preview never sends).
      curtis={{ available: false, message: 'Crazy Curtis is off in this preview.' }}
      viewing={sp.viewing === 'ended' ? { ended: true } : sp.viewing === '1' || screen === 'viewing-as' ? { name: 'Amber Zep', role: 'Sales rep' } : null}
    >
      <p className="mb-3 rounded-md border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-[12px] text-adm-warn">Developer preview: made-up people and quotes. Nothing here is saved, emailed or sent to Shopify.</p>
      {body}
    </AdminShell>
  )
}
