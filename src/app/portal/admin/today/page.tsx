import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowRight, Clock, Inbox, Phone, Plus, ShoppingBag } from 'lucide-react'
import { adminCan, requirePortalAdmin } from '@/lib/portal/admin/auth'
import { dateShort, dateTime, money, num } from '@/lib/portal/admin/format'
import { getRepRoster, repForAdmin } from '@/lib/portal/admin/reps'
import { createAdminClient } from '@/lib/supabase/admin'
import { confirmOrdersSoon } from '@/lib/quotes/confirmation'
import { getMyDay, type MyLead } from '@/lib/quotes/my-day'
import { quoteSendState, SEND_STATUS_LABEL, SEND_STATUS_TONE } from '@/lib/quotes/send-state'
import type { QuoteEventRow, QuoteRow } from '@/lib/quotes/types'
import { roofSummary } from '@/lib/pricing/engine'
import { Badge, Empty, PageHeader, Panel, Stat, StatGrid } from '@/components/portal/admin/ui'
import { OfferCountdown } from '@/components/quotes/OfferCountdown'
import { NewQuoteKey } from '@/components/quotes/admin/NewQuoteKey'

export const metadata: Metadata = { title: 'Your day' }

const greeting = (hour: number) => (hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening')

/**
 * Your day: a sales rep's start page (the 2026-12-08 meeting's "this is
 * what your day looks like"). New quote first, then their quotes: expiring
 * soon, waiting on the customer, ordered; and their leads. Sales reps start
 * here (it's their first section); other roles get it on Users & roles.
 */
export default async function YourDayPage() {
  const admin = await requirePortalAdmin('today')
  confirmOrdersSoon()
  const [roster, canLeads] = await Promise.all([getRepRoster(), adminCan('leads')])
  const rep = repForAdmin(admin, roster)
  const now = new Date().getTime()
  const day = await getMyDay(admin, rep?.id ?? null, now)

  // The send history of the quotes listed, for each one's status (sent, opened, expiring…).
  const listed = [...day.expiring, ...day.open]
  const { data: events } = listed.length
    ? await createAdminClient()
        .from('quote_events')
        .select('quote_id, kind, at, summary, data, actor')
        .in(
          'quote_id',
          listed.map((q) => q.id),
        )
        .in('kind', ['sent', 'note', 'reminder'])
    : { data: [] }
  const eventsOf = (id: string) => ((events ?? []) as (Pick<QuoteEventRow, 'kind' | 'at' | 'summary' | 'data' | 'actor'> & { quote_id: string })[]).filter((e) => e.quote_id === id)

  const storeHour = Number(new Date(now).toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: 'America/New_York' }))
  const first = admin.name.split(' ')[0] || 'there'
  const today = new Date(now).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'America/New_York' })

  const quoteRow = (q: QuoteRow, extra?: React.ReactNode) => {
    const state = quoteSendState(q, eventsOf(q.id), now)
    return (
      <li key={q.id}>
        <Link href={`/portal/admin/quotes/${q.id}/`} className="group flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 transition hover:bg-adm-ink/[0.03]">
          <span className="min-w-0 flex-1 basis-56">
            <span className="block truncate text-[13px] font-semibold text-adm-ink">
              {q.number} · {q.company || q.name}
            </span>
            <span className="block truncate text-[11.5px] text-adm-muted">{roofSummary(q.inputs)}</span>
          </span>
          <span className="flex shrink-0 flex-wrap items-center gap-1.5">
            <Badge tone={SEND_STATUS_TONE[state.status]}>{SEND_STATUS_LABEL[state.status]}</Badge>
            {extra}
          </span>
          <span className="w-24 shrink-0 text-right text-[13px] font-semibold tabular-nums text-adm-ink">{money(q.total)}</span>
          <ArrowRight className="hidden h-4 w-4 shrink-0 text-adm-faint transition group-hover:translate-x-0.5 group-hover:text-adm-blue-bright sm:block" />
        </Link>
      </li>
    )
  }

  const leadRow = (l: MyLead) => (
    <li key={l.id}>
      <Link href={`/portal/admin/leads/${l.id}/`} className="group flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 transition hover:bg-adm-ink/[0.03]">
        <span className="min-w-0 flex-1 basis-48">
          <span className="block truncate text-[13px] font-semibold text-adm-ink">{l.name || l.email || 'No name'}</span>
          <span className="block truncate text-[11.5px] text-adm-muted">{[l.project_type, l.phone, l.email].filter(Boolean).join(' · ') || '—'}</span>
        </span>
        <Badge tone={l.status === 'new' || !l.status ? 'gold' : 'neutral'}>{l.status ? l.status.charAt(0).toUpperCase() + l.status.slice(1) : 'New'}</Badge>
        <span className="w-20 shrink-0 text-right text-[11.5px] text-adm-muted">{dateShort(l.created_at)}</span>
      </Link>
    </li>
  )

  return (
    <>
      <NewQuoteKey />
      <PageHeader
        title="Your day"
        help={{
          what: 'Your start page: start a quote when someone calls, and see your own quotes and leads.',
          points: [
            'New quote: build a quote on the phone and send it with a pay link. You can also press the N key.',
            'Expiring soon: your quotes whose price lock ends within a day. A quick call can save the sale.',
            'Waiting on the customer: quotes you sent that aren’t paid yet. “Opened” means they looked at their quote page.',
            'Ordered: your quotes paid in the last 30 days. Each one is in Orders too.',
            canLeads ? 'My leads: people who might buy and are yours to call.' : 'Leads aren’t part of your role.',
          ],
        }}
        description={`${greeting(storeHour)}, ${first}. It’s ${today}.`}
      />

      <section className="adm-glass relative mb-3 overflow-hidden rounded-2xl p-4 sm:p-5">
        <span aria-hidden="true" className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-adm-gold/20 blur-3xl" />
        <span aria-hidden="true" className="pointer-events-none absolute -bottom-24 -left-10 h-56 w-56 rounded-full bg-accent/20 blur-3xl" />
        <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center">
          <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-accent-light to-accent-dark text-white shadow-[0_14px_30px_-12px_rgb(91_164_17/0.85)]">
            <Phone className="h-7 w-7" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[17px] font-extrabold leading-snug text-adm-ink sm:text-xl">Someone on the phone?</p>
            <p className="mt-0.5 text-[13px] text-adm-muted">Find them, build their kit, and send the quote with a pay link, in a few steps.</p>
          </div>
          <Link
            href="/portal/admin/quotes/new/"
            aria-keyshortcuts="n"
            className="inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-full bg-gradient-to-b from-accent-light to-accent px-6 text-[15px] font-extrabold text-white shadow-[0_14px_30px_-12px_rgb(91_164_17/0.85),inset_0_1px_0_rgb(255_255_255/0.3)] transition hover:-translate-y-0.5"
          >
            <Plus className="h-5 w-5" /> New quote
            <kbd aria-hidden="true" className="pointer-coarse:hidden ml-1 rounded border border-white/30 bg-white/15 px-1.5 text-[11px] font-bold">
              N
            </kbd>
          </Link>
        </div>
      </section>

      {!rep?.id && admin.role === 'sales_rep' && (
        <p role="alert" className="mb-2 rounded-md border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-[12.5px] text-adm-warn">
          Your login isn’t linked to a sales rep yet, so only quotes you made yourself show here. Ask an admin to link it on Sales reps.
        </p>
      )}

      <StatGrid className="mb-3" count={4}>
        <Stat hero label="Expiring soon" value={num(day.expiring.length)} sub="price lock ends within a day" help="Your open quotes whose price lock ends in the next 24 hours." />
        <Stat label="Waiting on the customer" value={num(day.open.length)} sub={`${money(day.openTotal)} open`} help="Your quotes that are open or at checkout, not paid yet. The amount adds up their totals." />
        <Stat label="Ordered" value={num(day.ordered.length)} sub={`${money(day.orderedTotal)} · last 30 days`} tone="info" help="Your quotes the customer paid in the last 30 days." />
        <Stat
          label="My leads"
          value={canLeads ? num(day.leads.length) : '—'}
          sub={day.leadsBy === 'owner' ? 'yours, still open' : 'from your quotes'}
          tone="info"
          help={day.leadsBy === 'owner' ? 'Open leads that are yours: you claimed them, or an admin gave them to you.' : 'Open leads behind your quotes. Once lead owners are turned on, this shows the leads you claim.'}
        />
      </StatGrid>

      <div className="grid gap-2 xl:grid-cols-2">
        <Panel
          title="Expiring soon"
          tone="dealers"
          meta={day.expiring.length ? `${num(day.expiring.length)} quote${day.expiring.length === 1 ? '' : 's'}` : undefined}
          help="Your quotes whose price lock ends within a day. Call them, or open the quote to resend it. After the lock ends, reprice it before sending again."
        >
          {day.expiring.length ? (
            <ul className="divide-y divide-adm-line-soft">
              {day.expiring.map((q) =>
                quoteRow(
                  q,
                  <span className="inline-flex items-center gap-1 text-[11.5px] text-adm-gold-text">
                    <Clock className="h-3.5 w-3.5" />
                    <OfferCountdown expiresAt={q.expires_at} serverNow={now} prefix="" endedText="ended" className="tabular-nums" />
                  </span>,
                ),
              )}
            </ul>
          ) : (
            <Empty>Nothing ends in the next day.</Empty>
          )}
        </Panel>

        <Panel
          title="Waiting on the customer"
          tone="sales"
          meta={day.open.length ? `${num(day.open.length)} · ${money(day.openTotal)}` : undefined}
          actions={
            <Link href="/portal/admin/quotes/" className="text-[11.5px] font-medium text-adm-blue-bright hover:underline">
              All quotes
            </Link>
          }
          help={{
            what: 'Your quotes that aren’t paid yet, newest first.',
            points: ['Not sent yet: saved but never emailed. Open it and press Send.', 'Sent or Opened: waiting on them. Opened means they looked at their quote page.', 'Price lock ended: reprice it, then send it again.'],
          }}
        >
          {day.open.length ? <ul className="divide-y divide-adm-line-soft">{day.open.slice(0, 25).map((q) => quoteRow(q))}</ul> : <Empty>No open quotes. Press New quote when the phone rings.</Empty>}
        </Panel>

        <Panel
          title="Ordered"
          tone="sales"
          meta="last 30 days"
          actions={
            <Link href="/portal/admin/orders/" className="inline-flex items-center gap-1 text-[11.5px] font-medium text-adm-blue-bright hover:underline">
              <ShoppingBag className="h-3.5 w-3.5" /> Orders
            </Link>
          }
          help="Your quotes the customer paid. The order is in Orders too, and the customer got an order confirmation with their warranty and tracking links."
        >
          {day.ordered.length ? (
            <ul className="divide-y divide-adm-line-soft">{day.ordered.slice(0, 25).map((q) => quoteRow(q, q.ordered_at ? <span className="text-[11.5px] text-adm-muted">{dateTime(q.ordered_at)}</span> : null))}</ul>
          ) : (
            <Empty>No orders from your quotes in the last 30 days yet.</Empty>
          )}
        </Panel>

        {canLeads && (
          <Panel
            title="My leads"
            tone="info"
            meta={day.leadsBy === 'owner' ? 'yours, still open' : 'from your quotes'}
            actions={
              <Link href={day.leadsBy === 'owner' ? '/portal/admin/leads/?owner=mine' : '/portal/admin/leads/'} className="inline-flex items-center gap-1 text-[11.5px] font-medium text-adm-blue-bright hover:underline">
                <Inbox className="h-3.5 w-3.5" /> All leads
              </Link>
            }
            help={
              day.leadsBy === 'owner'
                ? 'Leads that are yours and still open: you claimed them, or an admin gave them to you. Newest first.'
                : 'The leads behind your quotes that are still open. When lead owners are turned on, this lists the leads you claim instead.'
            }
          >
            {day.leads.length ? <ul className="divide-y divide-adm-line-soft">{day.leads.map(leadRow)}</ul> : <Empty>No open leads of yours right now.</Empty>}
          </Panel>
        )}
      </div>
    </>
  )
}
