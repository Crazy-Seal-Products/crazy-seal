import type { ReactNode } from 'react'
import { StaffNotesPanel } from '@/components/curtis/live/StaffNotesPanel'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { ShieldCheck, Star } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { getRegistration, REGISTRATION_STATUSES } from '@/lib/portal/admin/warranty'
import { resendWarrantyEmails, saveInstaller, saveRegistrationDetails } from '@/lib/portal/admin/warranty-actions'
import { customerName } from '@/lib/portal/admin/sales'
import { jobTypeOf } from '@/lib/warranty/classification'
import { certificateUrl } from '@/lib/warranty/certificate'
import { ORDER_CHECK_LABEL, recordedOrderCheck } from '@/lib/warranty/order-check'
import { dateTime, money0, num } from '@/lib/portal/admin/format'
import { BackLink, Badge, CellLink, ExternalButton, HelpLabel, KV, PageHeader } from '@/components/portal/admin/ui'
import { BoxSection, PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel } from '@/components/portal/admin/PagePanel'
import { ActionButton } from '@/components/portal/admin/controls'
import { DetailsForm, InstallerForm, ReviewDecisionForm, ReviewLauncher } from '@/components/portal/admin/warranty-client'

type Params = Promise<{ id: string }>

/** Around a part that brings its own padding (p-3): lines it up with the section's title. */
const INSET = 'px-1 @lg:px-3'

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const found = await getRegistration((await params).id)
  return { title: found ? `Warranty · ${found.reg.name}` : 'Warranty' }
}

function Photos({ title, urls }: { title: string; urls: string[] | null }) {
  if (!urls?.length) return null
  return (
    <div className="py-2.5">
      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-adm-muted">
        {title} · {urls.length}
      </p>
      <div className="grid grid-cols-3 gap-1.5 @sm:grid-cols-5 @2xl:grid-cols-6">
        {urls.map((src) => (
          <a key={src} href={src} target="_blank" rel="noopener noreferrer" className="block">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} alt="" loading="lazy" className="aspect-square w-full rounded-md border border-adm-line object-cover" />
          </a>
        ))}
      </div>
    </div>
  )
}

/**
 * One warranty registration, in one box: the photos, what the customer said and who installed
 * it beside the review (Approve, or Doesn't qualify with the reason) and the confirmation emails.
 * How to reach the customer (and what Shopify knows about them) is in the right-hand panel.
 */
export default async function AdminWarrantyPage({ params }: { params: Params }) {
  await requirePortalAdmin('warranties')
  const found = await getRegistration((await params).id)
  if (!found) notFound()
  const { reg: r, order, customer } = found
  // What the form's own order lookup found when the registration came in (null for older ones).
  const orderCheck = await recordedOrderCheck(r.id)
  const jobType = jobTypeOf(r)
  const hasPhotos = !!(r.before_photo_urls?.length || r.after_photo_urls?.length || r.photo_urls?.length)

  return (
    <>
      <BackLink href="/portal/admin/warranties/">Warranties</BackLink>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {r.name}
            <Badge tone={r.status === 'approved' ? 'good' : r.status === 'flagged' ? 'bad' : 'warn'}>{REGISTRATION_STATUSES.find((s) => s.key === r.status)?.label ?? r.status}</Badge>
            {jobType && (
              <Badge tone="neutral" dot={false}>
                {jobType}
              </Badge>
            )}
          </span>
        }
        helpLabel="this warranty"
        help={{
          what: 'One warranty sign-up: the customer’s photos, what they said, and who did the job.',
          points: [
            'The badges next to the name show its status (To review, Approved or Doesn’t qualify) and the kind of job, like RV.',
            'The line under the box’s title says when it was registered, and whether it came through the Pro Hub or was imported from WordPress.',
            'How to reach the customer, and their order, are in the panel on the right (the Customer button on smaller screens).',
            ...(hasPhotos ? ['“Open photo review” opens the big photo viewer, with Approve and Doesn’t qualify beside the photos.'] : []),
            '“Certificate” opens the customer’s warranty certificate in a new tab. Anyone with that link can open it.',
            'Saving changes here doesn’t email anyone. Only “Resend confirmation emails” does.',
          ],
        }}
        actions={
          <>
            {hasPhotos && <ReviewLauncher registrations={[r]}>Open photo review</ReviewLauncher>}
            <ExternalButton href={certificateUrl(r.id)}>Certificate</ExternalButton>
          </>
        }
      />

      <PagePanel
        title="Customer"
        help={{
          what: 'Who sent the form and how to reach them.',
          points: ['The order, and the customer in our online store (Shopify) with the same email, when we found them.', '“Edit details”, under What they said, fixes their contact details, order number or what they wrote.'],
        }}
      >
        <KV
          rows={[
            ['Name', r.name],
            ['Email', <a key="e" href={`mailto:${r.email}`} className="text-adm-blue-bright hover:underline">{r.email}</a>],
            ['Phone', r.phone || '—'],
            ['Order', order ? <CellLink key="o" href={`/portal/admin/orders/${order.legacyId}/`}>{order.name}</CellLink> : r.order_number ? `#${r.order_number.replace(/^#/, '')}` : '—'],
            ...(orderCheck
              ? ([
                  [
                    <HelpLabel
                      key="oc"
                      help="When the form came in, we looked for its order number in our Shopify orders (Shopify runs our online store). “Not found” doesn’t mean it’s fake: many people buy from a dealer."
                    >
                      Order check
                    </HelpLabel>,
                    ORDER_CHECK_LABEL[orderCheck],
                  ],
                ] as [ReactNode, ReactNode][])
              : []),
            ...(customer
              ? ([
                  [
                    <HelpLabel key="sc" help="The customer in our online store (Shopify) with the same email. Click the name to open them.">
                      Shopify customer
                    </HelpLabel>,
                    <CellLink key="c" href={`/portal/admin/customers/${customer.legacy_resource_id}/`}>{customerName(customer)}</CellLink>,
                  ],
                  [
                    <HelpLabel key="ol" help="How many online orders this customer has placed with us, and the total Shopify says they spent.">
                      Orders · lifetime
                    </HelpLabel>,
                    `${num(customer.number_of_orders)} · ${money0(customer.amount_spent)}`,
                  ],
                ] as [ReactNode, ReactNode][])
              : []),
          ]}
        />
      </PagePanel>

      <PageBox
        icon={<ShieldCheck />}
        title="Warranty registration"
        meta={`Registered ${dateTime(r.created_at)}${r.source === 'pro_hub' ? ' through the Pro Hub' : r.gf_entry_id ? ' · imported from WordPress' : ''}`}
        helpLabel="this registration"
        help={{
          what: 'Everything about this registration in one place.',
          points: [
            'First the photos, what the customer said and who did the job.',
            'Beside them (under them on a small screen): the review (Approve or Doesn’t qualify) and the confirmation emails.',
            'Each part saves on its own, with its own button. Staff notes, including why one doesn’t qualify, are at the bottom.',
          ],
        }}
        summary="Customer"
      >
        <div className="grid min-w-0 @4xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0">
            <BoxSection
              title="Photos"
              meta={r.photo_display_consent ? 'customer allows display' : 'no display consent'}
              help={{
                what: 'The photos the customer sent: Before, After, and other Photos.',
                points: [
                  'Click a photo to open it full size, or “Open photo review” at the top to see them big, Before beside After.',
                  '“Customer allows display” means they said we may show their photos on our website and social media.',
                ],
              }}
            >
              {hasPhotos ? (
                <div className="divide-y divide-adm-line-soft">
                  <Photos title="Before" urls={r.before_photo_urls} />
                  <Photos title="After" urls={r.after_photo_urls} />
                  <Photos title="Photos" urls={r.photo_urls} />
                </div>
              ) : (
                <p className="py-2 text-center text-[12.5px] text-adm-muted">No photos uploaded.</p>
              )}
            </BoxSection>

            <BoxSection
              flush
              title="What they said"
              help={{
                what: 'What the customer wrote on the form: the kind of job, a star rating from 1 to 5, job details, and how it went.',
                points: [
                  'Job type is worked out for you: RV when they picked RV roof on the form; for any other roof, Commercial when they gave a business name and Non-RV when they didn’t. Older registrations keep the type they were given before.',
                  '“Installer notes” are their notes about the person who did the job.',
                  '“Edit details” fixes their contact details, order number or what they wrote.',
                ],
              }}
            >
              <div className={INSET}>
                <KV
                  rows={[
                    ['Job type', jobType ?? 'Not given'],
                    [
                      'Rating',
                      r.rating ? (
                        <span key="r" className="inline-flex items-center gap-0.5 text-adm-gold-text">
                          {Array.from({ length: 5 }, (_, i) => (
                            <Star key={i} className={`h-3.5 w-3.5 ${i < r.rating! ? 'fill-current' : 'opacity-30'}`} />
                          ))}
                        </span>
                      ) : (
                        '—'
                      ),
                    ],
                    [
                      'Job details',
                      r.customer_details ? (
                        <span key="d" className="block whitespace-pre-line text-left">
                          {r.customer_details}
                        </span>
                      ) : (
                        '—'
                      ),
                    ],
                  ]}
                />
                {r.experience_notes && <p className="whitespace-pre-line border-t border-adm-line-soft px-3 py-2 text-[12.5px] leading-relaxed text-adm-text">{r.experience_notes}</p>}
                {r.contractor_notes && (
                  <p className="whitespace-pre-line border-t border-adm-line-soft px-3 py-2 text-[12.5px] leading-relaxed text-adm-text">
                    <span className="font-semibold text-adm-ink">Installer notes: </span>
                    {r.contractor_notes}
                  </p>
                )}
                <DetailsForm
                  action={saveRegistrationDetails.bind(null, r.id)}
                  className="border-t border-adm-line-soft px-3 pb-3 pt-2.5"
                  fields={[
                    { name: 'name', label: 'Name', value: r.name, required: true },
                    { name: 'email', label: 'Email', value: r.email, type: 'email', required: true },
                    { name: 'phone', label: 'Phone', value: r.phone, type: 'tel' },
                    { name: 'order_number', label: 'Order number', value: r.order_number },
                    { name: 'customer_details', label: 'Job details', value: r.customer_details, multiline: true },
                    { name: 'experience_notes', label: 'Experience notes', value: r.experience_notes, multiline: true },
                    { name: 'contractor_notes', label: 'Installer notes', value: r.contractor_notes, multiline: true },
                  ]}
                />
              </div>
            </BoxSection>

            <BoxSection
              flush
              title="Installation"
              help="Who did the job: the customer (DIY, do it yourself) or a dealer or contractor, and how to reach them. Fix anything here, then click “Save installer”."
            >
              <div className={INSET}>
                <InstallerForm
                  action={saveInstaller.bind(null, r.id)}
                  initial={{ install_type: r.install_type, installer_name: r.installer_name, installer_phone: r.installer_phone, installer_email: r.installer_email }}
                />
              </div>
            </BoxSection>
          </div>

          <div className="min-w-0 border-t border-adm-line @4xl:border-l @4xl:border-t-0">
            <BoxSection
              flush
              title="Warranty review"
              help={{
                what: 'Whether this registration qualifies for the warranty.',
                points: [
                  'Approve: the job qualifies. It saves at once.',
                  'Doesn’t qualify: asks you why, then to confirm. Your reason is saved as a staff note at the bottom of this box.',
                  'You can change your mind later with the other button. Nothing here emails the customer.',
                  'Contractors see this status on their own jobs. They never see the reason.',
                ],
              }}
            >
              <div className={INSET}>
                <ReviewDecisionForm id={r.id} status={r.status} />
              </div>
            </BoxSection>
            <BoxSection
              title="Confirmation emails"
              help="The email we sent when the form came in. It has a link to their warranty certificate. Send it again if they lost it or never got it. A sent email can’t be taken back."
            >
              <div className="grid gap-2 text-[12.5px] text-adm-muted">
                <p>Re-sends the registration confirmation (with the certificate link) to the customer, and to the installer if they gave a different email.</p>
                <ActionButton action={resendWarrantyEmails.bind(null, r.id)} confirm={`Send the confirmation emails to ${r.email} again?`}>
                  Resend confirmation emails
                </ActionButton>
              </div>
            </BoxSection>
          </div>
        </div>
        {/* Calls, notes and follow-ups staff logged about it (Curtis Live). */}
        <StaffNotesPanel type="warranty" id={r.id} section />
      </PageBox>
    </>
  )
}
