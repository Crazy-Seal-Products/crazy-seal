import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { getLead, LEAD_STATUSES, leadInterest, leadStatus, leadType } from '@/lib/portal/admin/leads'
import { setLeadStatus } from '@/lib/portal/admin/lead-actions'
import { sendLeadToZoho } from '@/lib/portal/admin/delivery-actions'
import { customerName } from '@/lib/portal/admin/sales'
import { dateTime, money0, num } from '@/lib/portal/admin/format'
import { BackLink, Badge, CellLink, HelpLabel, InfoTip, KV, PageHeader, Panel } from '@/components/portal/admin/ui'
import { ActionButton, StatusSelect } from '@/components/portal/admin/controls'

type Params = Promise<{ id: string }>

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const found = await getLead((await params).id)
  return { title: found?.lead.name ?? 'Lead' }
}

const TYPE_LABEL = { quote: 'Purchase quote', business: 'Dealer / partner inquiry', contact: 'Contact message' } as const

export default async function AdminLeadPage({ params }: { params: Params }) {
  await requirePortalAdmin('leads')
  const found = await getLead((await params).id)
  if (!found) notFound()
  const { lead: r, customer } = found
  const t = leadType(r)

  return (
    <>
      <BackLink href="/portal/admin/leads/">Leads</BackLink>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {r.name || r.email || 'Unnamed lead'}
            <Badge tone={t === 'business' ? 'gold' : t === 'quote' ? 'good' : 'neutral'}>{TYPE_LABEL[t]}</Badge>
          </span>
        }
        description={`Received ${dateTime(r.created_at)}${r.source_page ? ` from /${r.source_page.replace(/^\//, '')}` : ''}`}
        helpLabel="this lead"
        help={{
          what: 'One person who filled in a form on our website, and what they asked for. A lead is someone who might buy.',
          points: [
            'The badge says which form they used: a purchase quote, a dealer or partner inquiry, or a contact message.',
            'Change the status at the top right as you follow up. It saves right away and emails no one.',
            'If a Shopify customer has the same email, you see what they have bought under Shopify customer.',
          ],
        }}
        actions={<StatusSelect value={leadStatus(r)} options={LEAD_STATUSES} action={setLeadStatus.bind(null, r.id)} label="Lead status" />}
      />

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
        </div>
      </div>
    </>
  )
}
