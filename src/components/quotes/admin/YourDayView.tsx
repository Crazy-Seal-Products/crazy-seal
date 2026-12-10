import Link from 'next/link'
import { ArrowRight, CalendarClock, Clock, FileText, Inbox, ListChecks, Mic, PhoneCall, Plus, ShoppingBag, UserPlus } from 'lucide-react'
import { dateShort, dateTime, dayKey, money, num } from '@/lib/portal/admin/format'
import { shiftDay } from '@/lib/portal/admin/ranges'
import { roofSummary } from '@/lib/pricing/engine'
import type { MyDay, MyLead } from '@/lib/quotes/my-day'
import { SEND_STATUS_LABEL, SEND_STATUS_TONE, type QuoteSendState } from '@/lib/quotes/send-state'
import type { QuoteRow } from '@/lib/quotes/types'
import { Badge, Empty, PageHeader, Panel, Stat, StatGrid } from '@/components/portal/admin/ui'
import { OfferCountdown } from '../OfferCountdown'
import { NewQuoteKey } from './NewQuoteKey'
import { LIVE_NAME } from '@/lib/agent/live/config'
import { recordHref, type StaffNote } from '@/lib/notes/staff-notes'
import { MASCOT_HEAD } from '@/components/onboarding/mascot'
import { FollowUpDone } from '@/components/curtis/live/FollowUpDone'
import { followUpLabel } from '@/components/curtis/live/WorkBoard'

/**
 * The Dashboard (Admin > Dashboard, once "Your day"), everyone's start page,
 * drawn from what the page read. What you want to do comes first: Curtis Live
 * (talk, and he builds the quote, logs the call or adds the lead) and the
 * quote form; then your follow-ups, and your quotes (expiring soon, waiting on
 * the customer, ordered) and leads. Server-rendered; `states` is each listed
 * quote's send status (quoteSendState).
 */
export function YourDayView({
  greeting,
  first,
  today,
  now,
  day,
  states,
  canLeads,
  canQuotes = true,
  followUps = [],
  recentNotes = [],
  unlinkedRep,
}: {
  greeting: string
  first: string
  today: string
  now: number
  day: MyDay
  states: Record<string, QuoteSendState>
  canLeads: boolean
  /** The Quotes section: the quote buttons and lists. */
  canQuotes?: boolean
  /** Their open follow-ups (staff notes with a day), overdue first. */
  followUps?: StaffNote[]
  /** The last few notes they logged (Curtis Live), so a note without a follow-up day is still in sight. */
  recentNotes?: StaffNote[]
  /** A Sales rep whose login isn't linked to a rep yet. */
  unlinkedRep: boolean
}) {
  // Orders and Leads open on Month to date; these links ask for the days this page lists instead: the
  // last 30 days of orders (a Custom range), and leads of any date (range=all), so nothing listed here is
  // out of sight there.
  const day0 = dayKey(new Date(now))
  const ordersHref = `/portal/admin/orders/?${new URLSearchParams({ range: 'custom', from: shiftDay(day0, -30), to: day0 })}`
  const leadsHref = `/portal/admin/leads/?${new URLSearchParams(day.leadsBy === 'owner' ? { owner: 'mine', range: 'all' } : { range: 'all' })}`
  const quoteRow = (q: QuoteRow, extra?: React.ReactNode) => {
    const state = states[q.id]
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
            {state && <Badge tone={SEND_STATUS_TONE[state.status]}>{SEND_STATUS_LABEL[state.status]}</Badge>}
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
        title="Dashboard"
        help={{
          what: 'Your start page: what you want to do first, then your follow-ups, quotes and leads.',
          points: [
            `${LIVE_NAME}: tap Talk to ${LIVE_NAME} (or one of the tasks under it) and just say what you need. He builds the quote, logs the call or adds the lead while you talk.`,
            'Quote form: build a quote step by step yourself. You can also press the N key.',
            'Follow-ups: the days you asked to come back to something (tell Curtis Live “follow up Friday”). Press Done when it’s handled.',
            'Your quotes are the ones you’re the sales rep on, and the ones you made yourself.',
            'Expiring soon: your quotes whose price lock ends within a day. A quick call can save the sale.',
            'Waiting on the customer: quotes you sent that aren’t paid yet. “Opened” means they looked at their quote page.',
            'Ordered: your quotes paid in the last 30 days. Each one is in Orders too.',
            canLeads ? 'My leads: people who might buy and are yours to call.' : 'Leads aren’t part of your role.',
          ],
        }}
        description={`${greeting}, ${first}. It’s ${today}.`}
      />

      {/* What do you want to do? Curtis Live first, the quote form beside him. */}
      <section aria-labelledby="dash-live" className="adm-glass relative mb-3 overflow-hidden rounded-2xl border border-adm-gold/40 p-4 sm:p-5">
        <span aria-hidden="true" className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-adm-gold/25 blur-3xl" />
        <span aria-hidden="true" className="pointer-events-none absolute -bottom-24 -left-10 h-56 w-56 rounded-full bg-adm-blue-bright/15 blur-3xl" />
        <div className="relative flex flex-col gap-4 lg:flex-row lg:items-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={MASCOT_HEAD} alt="" className="h-14 w-14 shrink-0 rounded-2xl bg-gradient-to-b from-[#fff3d6] to-[#e8b04a] ring-2 ring-adm-gold/60" />
          <div className="min-w-0 flex-1">
            <p id="dash-live" className="text-[17px] font-extrabold leading-snug text-adm-ink sm:text-xl">
              What do you need? Just tell {LIVE_NAME}.
            </p>
            <p className="mt-0.5 text-[13px] text-adm-muted">He builds the quote, logs the call or adds the lead while you talk, and you watch it happen.</p>
          </div>
          <Link
            href="/portal/admin/live/"
            className="inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-full bg-gradient-to-b from-adm-gold-bright to-adm-gold px-6 text-[15px] font-extrabold text-adm-gold-ink shadow-[0_14px_30px_-12px_rgb(245_197_66/0.9),inset_0_1px_0_rgb(255_255_255/0.35)] transition hover:-translate-y-0.5"
          >
            <Mic className="h-5 w-5" /> Talk to {LIVE_NAME}
          </Link>
        </div>
        <ul className="relative mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            ...(canQuotes ? [{ start: 'quote', label: 'Build a quote', sub: 'Say who and what roof', icon: FileText }] : []),
            { start: 'log', label: 'Log a call', sub: 'Or a note, with a follow-up', icon: PhoneCall },
            ...(canLeads ? [{ start: 'lead', label: 'Add a lead', sub: 'Someone new called in', icon: UserPlus }] : []),
            { start: 'followups', label: 'My follow-ups', sub: followUps.length ? `${num(followUps.length)} open` : 'Nothing open', icon: ListChecks },
          ].map((t) => (
            <li key={t.start}>
              <Link
                href={`/portal/admin/live/?start=${t.start}`}
                className="group flex h-full items-start gap-2.5 rounded-xl border border-adm-line bg-adm-input/70 p-3 transition hover:-translate-y-0.5 hover:border-adm-gold/60"
              >
                <t.icon className="mt-0.5 h-4.5 w-4.5 shrink-0 text-adm-gold" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block text-[13.5px] font-semibold text-adm-ink">{t.label}</span>
                  <span className="block text-[11.5px] text-adm-muted">{t.sub}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
        {canQuotes && (
          <p className="relative mt-3 text-[12.5px] text-adm-muted">
            Rather click through it?{' '}
            <Link href="/portal/admin/quotes/new/" aria-keyshortcuts="n" className="inline-flex items-center gap-1 font-semibold text-adm-blue-bright hover:underline">
              <Plus className="h-3.5 w-3.5" /> Use the quote form
            </Link>{' '}
            <kbd aria-hidden="true" className="pointer-coarse:hidden rounded border border-adm-line px-1 text-[10.5px]">
              N
            </kbd>
          </p>
        )}
      </section>

      {followUps.length > 0 && (
        <Panel
          title="Follow-ups"
          tone="dealers"
          className="mb-3"
          meta={`${num(followUps.length)} open`}
          help="The days you asked to come back to something (tell Curtis Live “follow up Friday” when you log a call). Overdue and today first. Press Done when it’s handled."
        >
          <ul className="divide-y divide-adm-line-soft">
            {followUps.map((n) => {
              const href = recordHref(n.recordType, n.recordId)
              const overdue = n.followUpOn != null && n.followUpOn < day0
              return (
                <li key={n.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
                  <span className={overdue ? 'inline-flex w-28 shrink-0 items-center gap-1 text-[12px] font-semibold text-adm-red' : 'inline-flex w-28 shrink-0 items-center gap-1 text-[12px] font-semibold text-adm-gold-text'}>
                    <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                    {overdue ? 'Overdue' : n.followUpOn ? followUpLabel(n.followUpOn) : ''}
                  </span>
                  <span className="min-w-0 flex-1 basis-56">
                    <span className="block truncate text-[13px] font-semibold text-adm-ink">
                      {href ? (
                        <Link href={href} className="hover:underline">
                          {n.recordLabel}
                        </Link>
                      ) : (
                        n.recordLabel
                      )}
                    </span>
                    <span className="block truncate text-[11.5px] text-adm-muted">{n.body}</span>
                  </span>
                  <FollowUpDone id={n.id} />
                </li>
              )
            })}
          </ul>
        </Panel>
      )}

      {recentNotes.length > 0 && (
        <Panel
          title="Your recent notes"
          tone="info"
          className="mb-3"
          help="The last calls and notes you logged with Curtis Live, newest first. Each is also under Staff notes on its record’s page."
        >
          <ul className="divide-y divide-adm-line-soft">
            {recentNotes.map((n) => {
              const href = recordHref(n.recordType, n.recordId)
              return (
                <li key={n.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                  <span className="w-28 shrink-0 text-[11.5px] text-adm-muted">{dateShort(n.createdAt)}</span>
                  <span className="min-w-0 flex-1 basis-56">
                    <span className="block truncate text-[13px] font-semibold text-adm-ink">
                      {href ? (
                        <Link href={href} className="hover:underline">
                          {n.recordLabel || 'Note'}
                        </Link>
                      ) : (
                        n.recordLabel || 'Note'
                      )}
                    </span>
                    <span className="block truncate text-[11.5px] text-adm-muted">{n.body}</span>
                  </span>
                </li>
              )
            })}
          </ul>
        </Panel>
      )}

      {unlinkedRep && (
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
          {day.open.length ? <ul className="divide-y divide-adm-line-soft">{day.open.slice(0, 25).map((q) => quoteRow(q))}</ul> : <Empty>No open quotes. When the phone rings, tell Curtis Live, or use the quote form.</Empty>}
        </Panel>

        <Panel
          title="Ordered"
          tone="sales"
          meta="last 30 days"
          actions={
            <Link href={ordersHref} className="inline-flex items-center gap-1 text-[11.5px] font-medium text-adm-blue-bright hover:underline">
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
              <Link href={leadsHref} className="inline-flex items-center gap-1 text-[11.5px] font-medium text-adm-blue-bright hover:underline">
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
