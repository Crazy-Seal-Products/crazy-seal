import type { Metadata } from 'next'
import { StaffNotesPanel } from '@/components/curtis/live/StaffNotesPanel'
import { notFound } from 'next/navigation'
import { DollarSign, PhoneCall, Timer } from 'lucide-react'
import { adminCan, requirePortalAdmin } from '@/lib/portal/admin/auth'
import { describeLeadEvent, getLead, HOT_LABEL, isClosedStatus, leadsMark, leadInterest, leadSource, leadStatus, leadType, SOURCE_LABEL, statusLabel, statusOptions, type HotFlag } from '@/lib/portal/admin/leads'
import { leadPermissions, mayWorkLead, salesReps } from '@/lib/portal/admin/lead-owners'
import { sendLeadToZoho } from '@/lib/portal/admin/delivery-actions'
import { customerName } from '@/lib/portal/admin/sales'
import { ago, dateTime, money0, num } from '@/lib/portal/admin/format'
import { QUOTE_STATUS_LABEL, type QuoteStatus } from '@/lib/quotes/types'
import { BackLink, Badge, CellLink, HelpLabel, InfoTip, KV, PageHeader, Panel } from '@/components/portal/admin/ui'
import { ActionButton } from '@/components/portal/admin/controls'
import { LeadOwnerControl } from '@/components/portal/admin/leads/LeadOwnerControl'
import { AssignedNote } from '@/components/portal/admin/leads/AssignedNote'
import { CalledButton } from '@/components/portal/admin/leads/CalledButton'
import { LeadStatusSelect } from '@/components/portal/admin/leads/LeadStatusSelect'
import { LeadToaster } from '@/components/portal/admin/leads/LeadToaster'
import { LiveRefresh } from '@/components/portal/admin/leads/LiveRefresh'
import { ReferralPicker } from '@/components/portal/admin/leads/ReferralPicker'

type Params = Promise<{ id: string }>

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const found = await getLead((await params).id)
  return { title: found?.lead.name ?? 'Lead' }
}

const TYPE_LABEL = { quote: 'Purchase quote', business: 'Dealer / partner inquiry', contact: 'Contact message' } as const
const HOT_ICON: Record<HotFlag, typeof PhoneCall> = { call: PhoneCall, big: DollarSign, expiring: Timer }
const HOT_WHY: Record<HotFlag, string> = {
  call: 'They asked for a sales rep to call them. Once you have, press “Called them”.',
  big: 'Their open quote is a big one.',
  expiring: 'The price lock on their open quote ends soon.',
}

export default async function AdminLeadPage({ params }: { params: Params }) {
  const admin = await requirePortalAdmin('leads')
  const found = await getLead((await params).id)
  if (!found) notFound()
  const { lead: r, customer, ready, owner, quotes, hot, events, referred, mainQuoteId } = found
  const t = leadType(r)
  const [perms, reps, canOpenQuotes, canOpenContractors, mark] = await Promise.all([
    leadPermissions(admin, ready),
    salesReps().catch(() => []),
    adminCan('quotes'),
    adminCan('contractors'),
    leadsMark().catch(() => ''),
  ])
  const canWork = mayWorkLead(perms, owner?.id ?? null)
  const mine = Boolean(owner && owner.id === perms.myStaffId)
  const lastAssign = events.find((e) => (e.kind === 'assign' || e.kind === 'reassign') && e.toStaffId === owner?.id)
  const options = statusOptions(ready)

  return (
    <>
      <BackLink href="/portal/admin/leads/">Leads</BackLink>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {r.name || r.email || 'Unnamed lead'}
            <Badge tone={t === 'business' ? 'gold' : t === 'quote' ? 'good' : 'neutral'}>{TYPE_LABEL[t]}</Badge>
            {hot.map((f) => (
              <Badge key={f} tone="gold">
                {HOT_LABEL[f]}
              </Badge>
            ))}
          </span>
        }
        description={`Received ${dateTime(r.created_at)} · ${SOURCE_LABEL[leadSource(r)]}${r.source_page ? ` (/${r.source_page.replace(/^\//, '')})` : ''}`}
        helpLabel="this lead"
        help={{
          what: 'One person who asked us about buying or working with us, and what they asked for. A lead is someone who might buy.',
          points: [
            'The owner is the sales rep working the lead. Sales reps press Claim to take it; admins can give it to any rep.',
            'Change the status at the top right as you follow up. It saves right away and emails no one.',
            'History, at the bottom right, shows who claimed, assigned or moved this lead, and when.',
            'If a Shopify customer has the same email, you see what they have bought under Shopify customer.',
          ],
        }}
        actions={
          canWork ? (
            <LeadStatusSelect leadId={r.id} leadName={r.name || r.email || 'This lead'} value={leadStatus(r)} options={options} label="Lead status" />
          ) : (
            <span className="inline-flex items-center gap-1 text-[12px] text-adm-muted">
              <Badge tone="neutral">{statusLabel(leadStatus(r))}</Badge>
              <InfoTip label="Status" help={`${owner?.name ?? 'Another rep'} is working this lead, so only they or an admin can change its status.`} size="xs" />
            </span>
          )
        }
      />

      {/* Stays mounted while the lead is yours, so the note outlives the reload that clearing the notice causes. */}
      {mine && (
        <AssignedNote
          leadId={r.id}
          notice={Boolean(r.owner_notice_at)}
          text={`${lastAssign ? `${lastAssign.actorName || 'An admin'} assigned this lead to you ${ago(lastAssign.at)}.` : 'This lead was assigned to you.'} It’s yours now, so nobody else will call them.`}
        />
      )}

      <div className="grid gap-2 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid min-w-0 content-start gap-2">
          <Panel title="What they asked" tone="sales">
            <KV
              rows={[
                ['Interested in', leadInterest(r)],
                ...(r.project_type ? ([['Project type', r.project_type]] as [string, string][]) : []),
                ...(r.square_footage ? ([['Square footage', `${r.square_footage}`]] as [string, string][]) : []),
                ...(r.business_type ? ([['Business type', r.business_type]] as [string, string][]) : []),
                ...(r.how_heard ? ([['Heard about us', r.how_heard]] as [string, string][]) : []),
              ]}
            />
            {r.message && <p className="whitespace-pre-line border-t border-adm-line-soft px-3 py-2 text-[12.5px] leading-relaxed text-adm-text">{r.message}</p>}
          </Panel>

          <Panel
            title="Quotes"
            meta={quotes.length ? `${quotes.length}` : undefined}
            tone="sales"
            help={{
              what: 'The price quotes saved for this lead, newest first.',
              points: ['Gold labels at the top say why the lead is hot. An admin sets what counts under Leads › Settings.', ...hot.map((f) => HOT_WHY[f])],
            }}
          >
            {quotes.length ? (
              <ul className="divide-y divide-adm-line-soft text-[12.5px]">
                {quotes.map((q) => (
                  <li key={q.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-1.5">
                    {canOpenQuotes ? <CellLink href={`/portal/admin/quotes/${q.id}/`}>{q.number}</CellLink> : <span className="font-semibold text-adm-ink">{q.number}</span>}
                    <span className="font-semibold tabular-nums text-adm-ink">{money0(q.total)}</span>
                    <Badge tone={q.status === 'ordered' ? 'good' : q.status === 'open' || q.status === 'checkout' ? 'info' : 'neutral'}>{QUOTE_STATUS_LABEL[q.status as QuoteStatus] ?? q.status}</Badge>
                    {q.id === mainQuoteId && hot.includes('call') && <Badge tone="gold">Wants a call</Badge>}
                    <span className="ml-auto text-[11px] text-adm-faint">
                      {q.locked ? `price lock ends ${dateTime(q.expires_at)}` : `saved ${dateTime(q.created_at)}`}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-3 py-2.5 text-[12.5px] text-adm-muted">No quote for this lead yet.</p>
            )}
            {hot.length > 0 && (
              <ul className="flex flex-wrap gap-1.5 border-t border-adm-line-soft px-3 py-2">
                {hot.map((f) => {
                  const Icon = HOT_ICON[f]
                  return (
                    <li key={f} className="inline-flex items-center gap-1 text-[11.5px] text-adm-gold-text">
                      <Icon aria-hidden="true" className="h-3.5 w-3.5" />
                      {HOT_WHY[f]}
                      {f === 'call' && canWork && ready && <CalledButton leadId={r.id} leadName={r.name || r.email || 'This lead'} compact />}
                    </li>
                  )
                })}
              </ul>
            )}
          </Panel>

          {(r.photo_urls?.length ?? 0) > 0 && (
            <Panel title="Photos" meta={`${r.photo_urls!.length}`}>
              <div className="grid grid-cols-3 gap-1.5 p-2 sm:grid-cols-5">
                {r.photo_urls!.map((src) => (
                  <a key={src} href={src} target="_blank" rel="noopener noreferrer" className="block">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={src} alt="" loading="lazy" className="aspect-square w-full rounded-md border border-adm-line object-cover" />
                  </a>
                ))}
              </div>
            </Panel>
          )}
        </div>

        <div className="grid content-start gap-2">
          <Panel
            title="Owner"
            tone="dealers"
            help={{
              what: 'The sales rep working this lead, so two people don’t call the same person.',
              points: [
                'Sales reps: press Claim to make it yours. Release gives it back, so another rep can take it.',
                'Admins: pick a rep from the menu to give it to them, or Unclaimed to take it off them. They see it in the admin straight away.',
                'If two reps press Claim at once, the first one gets it and the other is told who has it.',
              ],
            }}
          >
            {ready ? (
              <div className="grid gap-1.5 px-3 py-2.5 text-[12.5px]">
                <LeadOwnerControl leadId={r.id} leadName={r.name || r.email || 'this lead'} owner={owner} perms={perms} reps={reps} closed={isClosedStatus(leadStatus(r))} />
                {owner && r.claimed_at && <p className="text-[11.5px] text-adm-muted">{mine ? 'Yours' : `${owner.name}’s`} since {dateTime(r.claimed_at)}</p>}
                {!owner && !perms.canClaim && !perms.canAssign && <p className="text-[11.5px] text-adm-muted">Nobody is working this lead yet. A sales rep can claim it.</p>}
              </div>
            ) : (
              <p className="px-3 py-2.5 text-[12.5px] text-adm-muted">Owners start once the database update for lead owners (058) is applied.</p>
            )}
          </Panel>

          <Panel
            title="Referred to contractor"
            tone="dealers"
            help={{
              what: 'The contractor we handed this lead to, for example when the buyer wants someone to install it for them.',
              points: ['Set it when you pass the lead on, so we can follow up with that contractor later.', 'It shows on the lead’s card on the board.'],
            }}
          >
            {ready ? (
              <ReferralPicker leadId={r.id} referred={referred} canEdit={canWork} canOpenContractors={canOpenContractors} />
            ) : (
              <p className="px-3 py-2.5 text-[12.5px] text-adm-muted">This starts once the database update for lead owners (058) is applied.</p>
            )}
          </Panel>

          <Panel title="Contact" tone="info">
            <KV
              rows={[
                ['Email', r.email ? <a href={`mailto:${r.email}`} className="text-adm-blue-bright hover:underline">{r.email}</a> : '—'],
                ['Phone', r.phone ? <a href={`tel:${r.phone}`} className="text-adm-blue-bright hover:underline">{r.phone}</a> : '—'],
                ['Location', r.location || '—'],
                [
                  <HelpLabel key="t" help="Yes means they agreed that we can send them text messages.">
                    Texting OK
                  </HelpLabel>,
                  r.texting_consent ? 'Yes' : 'No',
                ],
                ...(r.website ? ([['Website', r.website]] as [string, string][]) : []),
              ]}
            />
          </Panel>
          <Panel
            title="Shopify customer"
            tone="sales"
            help="The customer in Shopify (the system that runs our online store) with the same email as this lead. Lifetime spend is everything they have spent with us."
          >
            {customer ? (
              <KV
                rows={[
                  ['Customer', <CellLink key="c" href={`/portal/admin/customers/${customer.legacy_resource_id}/`}>{customerName(customer)}</CellLink>],
                  ['Orders', num(customer.number_of_orders)],
                  ['Lifetime spend', money0(customer.amount_spent)],
                ]}
              />
            ) : (
              <p className="px-3 py-2.5 text-[12.5px] text-adm-muted">No Shopify customer with this email yet.</p>
            )}
          </Panel>
          <Panel title="Where they came from" help="How this person first found our website, before they filled in the form.">
            <KV
              rows={[
                [
                  <HelpLabel key="s" help="The website or ad that first sent them to us. “Direct” means we have no record of one.">
                    First source
                  </HelpLabel>,
                  [r.first_utm_source, r.first_utm_medium].filter(Boolean).join(' / ') || 'Direct',
                ],
                [
                  <HelpLabel key="c" help="The name of the ad or email campaign that brought them, if there was one.">
                    Campaign
                  </HelpLabel>,
                  r.first_utm_campaign || '—',
                ],
                [
                  <HelpLabel key="l" help="The first page of our website they saw.">
                    Landing page
                  </HelpLabel>,
                  r.first_landing_page || '—',
                ],
                [
                  <HelpLabel key="r" help="The website they were on just before they first came to ours.">
                    Referrer
                  </HelpLabel>,
                  r.first_referrer || '—',
                ],
              ]}
            />
          </Panel>
          <Panel
            title="Zoho CRM"
            help={
              r.contractor_id
                ? 'Zoho CRM is where our sales team keeps track of customers. This request came from a contractor’s own page, so it is not sent to Zoho.'
                : 'Zoho CRM is where our sales team keeps track of customers. Each website lead is sent there when it arrives.'
            }
          >
            <KV
              rows={[
                ['Lead in Zoho', r.zoho_lead_id ? 'Yes' : 'Not synced'],
                ['Synced', r.zoho_synced_at ? dateTime(r.zoho_synced_at) : '—'],
              ]}
            />
            {/* A lead that didn't reach Zoho can be sent again here. A repeat enquiry is linked to
                the lead Zoho already has, with a note, so sending twice never makes a duplicate. */}
            {!r.zoho_lead_id && !r.contractor_id && (
              <div className="border-t border-adm-line-soft px-3 py-2">
                <ActionButton action={sendLeadToZoho.bind(null, r.id)}>Send to Zoho</ActionButton>
                <InfoTip
                  label="Send to Zoho"
                  help="Sends this lead to Zoho CRM now. If Zoho already has a lead with this email, it adds a note to it instead of making a copy. The customer gets no email."
                  className="ml-1"
                />
              </div>
            )}
          </Panel>

          <Panel
            title="History"
            meta={events.length ? `${events.length}` : undefined}
            help="Every claim, release and assignment of this lead, and every change of status or referral, with who did it and when. Nothing here can be edited."
          >
            {events.length ? (
              <ol className="divide-y divide-adm-line-soft text-[12.5px]">
                {events.map((e) => (
                  <li key={e.id} className="px-3 py-1.5">
                    <p className="text-adm-text">{describeLeadEvent(e)}</p>
                    <p className="text-[11px] text-adm-faint" title={dateTime(e.at)}>
                      {dateTime(e.at)} · {ago(e.at)}
                    </p>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="px-3 py-2.5 text-[12.5px] text-adm-muted">{ready ? 'No changes yet.' : 'The history starts once the database update for lead owners (058) is applied.'}</p>
            )}
          </Panel>
        </div>
      </div>
      {/* Calls, notes and follow-ups staff logged about it (Curtis Live). */}
      <StaffNotesPanel type="lead" id={r.id} className="mt-2" />
      {/* Changes others make (a new owner, a new status) show up here within half a minute. */}
      <LiveRefresh mark={mark} />
      <LeadToaster />
    </>
  )
}
