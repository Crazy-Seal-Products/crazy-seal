import type { Metadata } from 'next'
import { Bug, HeartPulse, Hourglass, MailWarning, UserRoundX } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { dismissDelivery, retryAllFailed, retryDelivery, sendLeadToZoho, sendMissingLeadsToZoho } from '@/lib/portal/admin/delivery-actions'
import { getDeliveries, subjectHref, TOPIC_LABEL, type DeliveryRow } from '@/lib/portal/admin/deliveries'
import { ago, dateTime, num } from '@/lib/portal/admin/format'
import { ActionButton } from '@/components/portal/admin/controls'
import { Badge, CellLink, Empty, PageHeader, Table, TBody, Td, Th, THead, Tr } from '@/components/portal/admin/ui'
import { BoxSection, PageBox, type BoxView } from '@/components/portal/admin/PageBox'
import { PagePanel, PanelGrid, PanelNote, PanelStat } from '@/components/portal/admin/PagePanel'

export const metadata: Metadata = { title: 'Deliveries' }
export const dynamic = 'force-dynamic'

const LEVEL = { ok: ['good', 'OK'], warn: ['warn', 'Check'], fail: ['bad', 'Down'] } as const

function DeliveryTable({ rows, failed }: { rows: DeliveryRow[]; failed: boolean }) {
  return (
    <Table>
      <THead>
        <Th>What</Th>
        <Th className="hidden @2xl:table-cell">For</Th>
        <Th className="hidden @xl:table-cell">{failed ? 'Why it failed' : 'Last problem'}</Th>
        <Th align="right" className="hidden @md:table-cell" help="How many times we tried to send it, out of the most we will try.">
          Tries
        </Th>
        <Th align="right" className="hidden @md:table-cell">
          {failed ? 'Since' : 'Next try'}
        </Th>
        <Th />
      </THead>
      <TBody>
        {rows.map((r) => {
          const href = subjectHref(r.subject)
          const when = failed ? ago(r.createdAt) : r.status === 'sending' ? 'sending now' : dateTime(r.nextAttemptAt)
          return (
            <Tr key={r.id}>
              <Td className="whitespace-normal">
                {href ? <CellLink href={href}>{TOPIC_LABEL[r.topic] ?? r.topic}</CellLink> : (TOPIC_LABEL[r.topic] ?? r.topic)}
                {/* Narrow panels hide the For, Tries and Since columns: show them here instead. */}
                <span className="block break-all text-[11px] text-adm-muted @2xl:hidden">{r.to ?? '—'}</span>
                <span className="block text-[11px] text-adm-faint @md:hidden">
                  {r.attempts} of {r.maxAttempts} tries · {failed || r.status === 'sending' ? when : `next try ${when}`}
                </span>
              </Td>
              <Td muted className="hidden whitespace-normal break-all @2xl:table-cell">
                {r.to ?? '—'}
              </Td>
              <Td muted className="hidden max-w-[28rem] whitespace-normal @xl:table-cell">
                <span className="line-clamp-2 break-words">{r.lastError ?? '—'}</span>
              </Td>
              <Td align="right" muted className="hidden @md:table-cell">
                {r.attempts} of {r.maxAttempts}
              </Td>
              <Td align="right" muted className="hidden @md:table-cell">
                {when}
              </Td>
              <Td align="right">
                <span className="inline-flex flex-wrap justify-end gap-1.5">
                  <ActionButton action={retryDelivery.bind(null, r.id)}>{failed ? 'Send again' : 'Send now'}</ActionButton>
                  {failed && (
                    <ActionButton action={dismissDelivery.bind(null, r.id)} confirm="Dismiss this one? It won’t be tried again." tone="danger">
                      Dismiss
                    </ActionButton>
                  )}
                </span>
              </Td>
            </Tr>
          )
        })}
      </TBody>
    </Table>
  )
}

const NO_OUTBOX = 'The delivery queue isn’t available yet (database migration 039_outbox.sql hasn’t been applied). Until it is, emails and CRM pushes are sent once, with no retry.'

/**
 * What the site couldn't send by itself: deliveries that gave up, ones waiting to be tried
 * again, site leads that never reached Zoho, the health checks and the last day's errors. One
 * box with a tab for each; the counts that used to sit in tiles on top are in the right-hand
 * panel (PagePanel).
 */
export default async function AdminDeliveriesPage() {
  await requirePortalAdmin('deliveries')
  const { outbox, missingLeads, errors, health, zohoDays } = await getDeliveries()
  const failed = outbox?.failed ?? []
  const waiting = outbox?.waiting ?? []
  const problems = health.checks.filter((c) => c.level !== 'ok')

  const views: BoxView[] = [
    {
      id: 'gave-up',
      label: 'Gave up',
      icon: <MailWarning />,
      count: outbox ? failed.length : null,
      title: 'Deliveries that gave up',
      meta: failed.length ? 'Send again once the cause is fixed, or dismiss' : undefined,
      help: {
        what: 'Emails and updates that failed every try. Fix the cause first, then send them again.',
        points: [
          '“Send again” tries one right now. “Send all again” tries up to 50 at once.',
          '“Dismiss” means it is never tried again. Use it when it is no longer needed.',
          'When the first column is a link, it opens the lead, warranty or quote it belongs to.',
        ],
      },
      content: !outbox ? (
        <Empty>{NO_OUTBOX}</Empty>
      ) : failed.length ? (
        <BoxSection flush actions={failed.length > 1 ? <ActionButton action={retryAllFailed}>Send all again</ActionButton> : undefined}>
          <DeliveryTable rows={failed} failed />
        </BoxSection>
      ) : (
        <Empty>Nothing has given up. Every email, Zoho push and Meta event either went or is still being retried.</Empty>
      ),
    },
    {
      id: 'waiting',
      label: 'Waiting',
      icon: <Hourglass />,
      count: outbox ? waiting.length : null,
      title: 'Waiting to be tried again',
      meta: 'These retry automatically',
      help: 'Emails and updates that didn’t go the first time. The website tries again by itself, and waits longer after each try. “Send now” tries one straight away.',
      content: !outbox ? (
        <Empty>{NO_OUTBOX}</Empty>
      ) : waiting.length ? (
        <DeliveryTable rows={waiting} failed={false} />
      ) : (
        <Empty>Nothing is waiting to be tried again.</Empty>
      ),
    },
    {
      id: 'zoho',
      label: 'Not in Zoho',
      icon: <UserRoundX />,
      count: missingLeads ? missingLeads.length : null,
      title: 'Leads not in Zoho CRM',
      meta: `Site leads from the last ${zohoDays} days with no Zoho id`,
      help: {
        what: `People who filled in a form on our website in the last ${zohoDays} days, but who are not in Zoho CRM yet.`,
        points: ['“Send to Zoho” adds one now. “Send all to Zoho” sends up to 25 at a time, oldest first.', 'It is safe to send the same lead twice.'],
      },
      content: !missingLeads ? (
        <Empty>Leads couldn’t be read just now.</Empty>
      ) : missingLeads.length ? (
        <BoxSection flush actions={missingLeads.length > 1 ? <ActionButton action={sendMissingLeadsToZoho.bind(null, zohoDays)}>Send all to Zoho</ActionButton> : undefined}>
          <p className="border-b border-adm-line-soft px-4 py-2 text-[12px] leading-snug text-adm-muted @lg:px-6">
            Sending a lead again is safe to repeat: when Zoho already has a lead with that email, this one is linked to it and the enquiry is added there as a note,
            rather than creating a second lead. Quote requests from contractor pages aren’t listed; they were never sent to Zoho.
          </p>
          <Table>
            <THead>
              <Th>Lead</Th>
              <Th className="hidden @xl:table-cell">Email</Th>
              <Th className="hidden @2xl:table-cell">What Zoho said</Th>
              <Th align="right" className="hidden @md:table-cell">
                Received
              </Th>
              <Th />
            </THead>
            <TBody>
              {missingLeads.map((l) => (
                <Tr key={l.id}>
                  <Td className="whitespace-normal">
                    <CellLink href={`/portal/admin/leads/${l.id}/`}>{l.name}</CellLink>
                    {/* Narrow panels hide the Email and Received columns: show them here instead. */}
                    <span className="block break-all text-[11px] text-adm-muted @xl:hidden">{l.email}</span>
                    <span className="block text-[11px] text-adm-faint @md:hidden">received {ago(l.createdAt)}</span>
                  </Td>
                  <Td muted className="hidden whitespace-normal break-all @xl:table-cell">
                    {l.email}
                  </Td>
                  <Td muted className="hidden max-w-[28rem] whitespace-normal @2xl:table-cell">
                    <span className="line-clamp-2 break-words">{l.error ?? 'Not tried, or the reason wasn’t recorded'}</span>
                  </Td>
                  <Td align="right" muted className="hidden @md:table-cell">
                    {ago(l.createdAt)}
                  </Td>
                  <Td align="right">
                    <ActionButton action={sendLeadToZoho.bind(null, l.id)}>Send to Zoho</ActionButton>
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </BoxSection>
      ) : (
        <Empty>Every site lead from the last {zohoDays} days is in Zoho.</Empty>
      ),
    },
    {
      id: 'health',
      label: 'Health',
      icon: <HeartPulse />,
      count: problems.length || null,
      title: 'Health checks',
      meta: health.status === 'ok' ? 'Everything is working' : `${problems.length} to look at`,
      help: {
        what: 'Quick tests of the parts the website depends on, like our database and the timed tasks. They run each time you open this page.',
        points: ['OK: it works.', 'Check: it works, but something needs a look.', 'Down: it is broken, and the website can’t do part of its job.'],
      },
      content: (
        <ul className="divide-y divide-adm-line-soft text-[12.5px]">
          {health.checks.map((c) => (
            <li key={c.name} className="flex flex-wrap items-start gap-x-2.5 gap-y-1 px-4 py-2.5 @lg:px-6">
              <Badge tone={LEVEL[c.level][0]}>{LEVEL[c.level][1]}</Badge>
              <span className="font-semibold capitalize text-adm-ink">{c.name}</span>
              <span className="min-w-0 flex-1 basis-64 break-words text-adm-muted">{c.detail}</span>
            </li>
          ))}
        </ul>
      ),
    },
    {
      id: 'errors',
      label: 'Errors',
      icon: <Bug />,
      count: errors ? errors.length : null,
      title: 'Errors in the last 24 hours',
      meta: 'Each different error once, with how often it happened',
      help: 'Problems the website ran into, on our server or in a visitor’s browser. If a visitor saw an error page, its reference code is shown here too, so you can match their report.',
      content: !errors ? (
        <Empty>Errors aren’t being kept yet (database migration 041_error_events.sql hasn’t been applied). They are still written to Vercel’s logs.</Empty>
      ) : errors.length ? (
        <Table>
          <THead>
            <Th>Error</Th>
            <Th className="hidden @md:table-cell">Where</Th>
            <Th align="right" help="How many times this error happened on the day it was last seen.">
              Times
            </Th>
            <Th align="right">Last seen</Th>
          </THead>
          <TBody>
            {errors.map((e) => (
              <Tr key={e.fingerprint}>
                <Td className="max-w-[34rem] whitespace-normal">
                  <span className="line-clamp-2 break-words text-adm-ink">{e.message}</span>
                  {e.digest && <span className="block text-[11px] text-adm-faint">Reference shown to the visitor: {e.digest}</span>}
                </Td>
                <Td muted className="hidden whitespace-normal break-all @md:table-cell">
                  {e.route ?? e.path ?? '—'}
                  <span className="block text-[11px] text-adm-faint">{e.source === 'client' ? 'in a visitor’s browser' : 'on the server'}</span>
                </Td>
                <Td align="right">{num(e.count)}</Td>
                <Td align="right" muted>
                  {ago(e.last_seen_at)}
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      ) : (
        <Empty>No errors in the last 24 hours.</Empty>
      ),
    },
  ]

  return (
    <>
      <PageHeader
        title="Deliveries"
        help={{
          what: 'When someone fills in a form, the website sends messages by itself. This page shows the ones that didn’t go out.',
          points: [
            'The messages are emails, new leads for Zoho CRM (where we track people who might buy), and notes to Meta (Facebook ads) that a lead came in.',
            'If one fails, the website tries again by itself for about three days.',
            'Ones that still fail are under Gave up. Fix the cause, then send them again.',
            'The Health and Errors tabs show the website’s health checks and its recent errors.',
            'The counts are in the panel on the right (the Summary button on smaller screens).',
          ],
        }}
      />

      <PagePanel
        title="Deliveries"
        help={{
          what: 'How many messages still need sending, and how the website is doing, at a glance.',
          points: ['The tabs in the box have the same counts, with the lists.', 'They are worked out each time you open this page.'],
        }}
      >
        <PanelStat
          hero
          label="Need a person"
          value={outbox ? num(failed.length) : '—'}
          sub="Gave up after every retry"
          help="Emails and updates that failed every try, so the website stopped trying. Someone needs to send them again or dismiss them."
        />
        <PanelGrid>
          <PanelStat
            compact
            label="Waiting"
            value={outbox ? num(waiting.length) : '—'}
            sub="To retry by itself"
            help="Emails and updates that haven’t gone yet. The website will try them again by itself."
          />
          <PanelStat
            compact
            label="Not in Zoho"
            value={missingLeads ? num(missingLeads.length) : '—'}
            sub={`Site leads, last ${zohoDays} days`}
            help={`People who filled in a form on our website in the last ${zohoDays} days but never reached Zoho CRM. Quote requests from contractor pages are left out.`}
          />
          <PanelStat
            compact
            label="Errors"
            value={errors ? num(errors.length) : '—'}
            sub="Last 24 hours"
            help="How many different errors the website ran into in the last 24 hours. An error that happens many times in a day counts once."
          />
          <PanelStat
            compact
            label="Health"
            value={problems.length ? num(problems.length) : 'OK'}
            sub={problems.length ? 'To look at' : 'Everything is working'}
            help="How many of the health checks say Check or Down. OK means every check passed."
          />
        </PanelGrid>
        <PanelNote>Emails, Zoho CRM pushes and Meta events are tried again by themselves for about three days before they show under Need a person.</PanelNote>
      </PagePanel>

      <PageBox views={views} tabsLabel="Delivery lists" />
    </>
  )
}
