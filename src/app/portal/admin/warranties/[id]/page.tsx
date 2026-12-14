import type { ReactNode } from 'react'
import { StaffNotesPanel } from '@/components/curtis/live/StaffNotesPanel'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { ShieldCheck, Star } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { getRegistration, nextToReview, statusOf } from '@/lib/portal/admin/warranty'
import { saveInstaller, saveRegistrationDetails } from '@/lib/portal/admin/warranty-actions'
import { customerName } from '@/lib/portal/admin/sales'
import { jobTypeOf } from '@/lib/warranty/classification'
import { certificateUrl } from '@/lib/warranty/certificate'
import { hasInstallerRecipient } from '@/lib/email/warranty'
import { ORDER_CHECK_LABEL, recordedOrderCheck } from '@/lib/warranty/order-check'
import { CERTIFICATE_TOPICS, latestApproval, readInfoRequest, registrationEmails, reviewEvents, reviewIsOn, undoBlocker } from '@/lib/warranty/review'
import { IN_REVIEW, infoItem, isReviewStatus, readNotApproved, REVIEW_STATUS_LABEL, type ReviewStatus } from '@/lib/warranty/review-shared'
import { dateTime, money0, num } from '@/lib/portal/admin/format'
import { one, type SearchParams } from '@/lib/portal/admin/params'
import { BackLink, Badge, CellLink, ExternalButton, HelpLabel, KV, PageHeader } from '@/components/portal/admin/ui'
import { BoxSection, PageBox } from '@/components/portal/admin/PageBox'
import { PagePanel } from '@/components/portal/admin/PagePanel'
import { DetailsForm, InstallerForm, ReviewLauncher } from '@/components/portal/admin/warranty-client'
import { ReviewDesk, ReviewPhotos } from '@/components/portal/admin/warranty-review'
import { buildTimeline, Timeline } from '@/components/portal/admin/warranty-timeline'

type Params = Promise<{ id: string }>

/** Around a part that brings its own padding (p-3): lines it up with the section's title. */
const INSET = 'px-1 @lg:px-3'

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const found = await getRegistration((await params).id)
  return { title: found ? `Warranty · ${found.reg.name}` : 'Warranty' }
}

const STATUS_TONE: Record<string, 'warn' | 'bad' | 'gold' | 'good' | 'info' | 'neutral'> = {
  submitted: 'warn',
  resubmitted: 'gold',
  flagged: 'info',
  approved: 'good',
  not_approved: 'bad',
}

/**
 * One warranty registration, in one box: the photos, what the customer said and who installed
 * it beside the review (Approve, Ask for more, or Doesn't qualify with the reason: the owner's
 * decisions of 2026-12-13 and 2026-12-14) and its timeline. How to reach the customer (and what
 * Shopify knows about them) is in the right-hand panel.
 */
export default async function AdminWarrantyPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  await requirePortalAdmin('warranties')
  const found = await getRegistration((await params).id)
  if (!found) notFound()
  const sp = await searchParams
  const { reg: r, order, customer } = found
  const reviewOn = await reviewIsOn()
  // What the form's own order lookup found when the registration came in (null for older ones).
  const [orderCheck, events, emails, nextId] = await Promise.all([recordedOrderCheck(r.id), reviewEvents(r.id), registrationEmails(r.id), nextToReview(r.id)])
  const jobType = jobTypeOf(r)
  const status = statusOf(r, reviewOn)
  const statusLabel = REVIEW_STATUS_LABEL[status as ReviewStatus] ?? status
  // Filed since the review began: its certificate goes out only when it's approved.
  const underReview = reviewOn && r.review_required === true

  // The approval, and whether it can still be taken back (under the review: only while nobody has the certificate).
  const approval = events ? latestApproval(events) : null
  // One from before the review can always go back to To review (nothing was emailed when it was approved).
  const canUndo = status === 'approved' && (underReview ? !(await undoBlocker(r, events, emails)) : true)
  const approvedFrom = approval?.detail?.from
  const undoBackTo = REVIEW_STATUS_LABEL[isReviewStatus(approvedFrom) && approvedFrom !== 'approved' ? approvedFrom : 'submitted']
  // How the customer's certificate is doing: the newest email that carried it to them.
  const approvedAt = approval ? Date.parse(approval.created_at) : r.approved_at ? Date.parse(r.approved_at) : 0
  const certificateEmails = emails.filter((e) => CERTIFICATE_TOPICS.has(e.topic) && e.to.toLowerCase().includes(r.email.toLowerCase()) && Date.parse(e.at) >= approvedAt)
  const lastSent = certificateEmails.filter((e) => e.status === 'sent').at(-1)
  const anyWaiting = certificateEmails.some((e) => e.status === 'pending' || e.status === 'sending')
  const allFailed = certificateEmails.length > 0 && certificateEmails.every((e) => e.status === 'dead' || e.status === 'dismissed')
  const reviewer = approval?.actor_name ?? r.reviewed_by_name
  const approvedWhen = approval?.created_at ?? r.approved_at
  const approvedLine =
    status !== 'approved'
      ? null
      : underReview
        ? `Approved${approvedWhen ? ` ${dateTime(approvedWhen)}` : ''}${reviewer ? ` by ${reviewer}` : ''}. ${
            lastSent ? `Certificate emailed ${dateTime(lastSent.sentAt ?? lastSent.at)}.` : anyWaiting ? 'The certificate email is on its way.' : allFailed ? 'The certificate email failed: resend it.' : 'Certificate emailed.'
          }`
        : `Approved${approvedWhen ? ` ${dateTime(approvedWhen)}` : ''}${reviewer ? ` by ${reviewer}` : ''}. It came in before the review began, so its certificate was emailed then.`
  // Doesn't qualify: when, by whom and why, and where "Put back" returns it.
  const lastNo = [...(events ?? [])].reverse().find((e) => e.kind === 'not_approved') ?? null
  const noWhy = readNotApproved(r.not_approved_reason)
  const noFrom = lastNo?.detail?.from
  const noBy = lastNo?.actor_name ?? r.reviewed_by_name
  const noWhen = lastNo?.created_at ?? r.not_approved_at
  const notApproved =
    status === 'not_approved'
      ? {
          line: `Marked Doesn’t qualify${noWhen ? ` ${dateTime(noWhen)}` : ''}${noBy ? ` by ${noBy}` : ''}.`,
          reason: [noWhy?.label, noWhy?.note ?? lastNo?.note].filter(Boolean).join(': ') || null,
          backTo: REVIEW_STATUS_LABEL[underReview && typeof noFrom === 'string' && (IN_REVIEW as string[]).includes(noFrom) ? (noFrom as (typeof IN_REVIEW)[number]) : 'submitted'],
        }
      : null

  // The photos the customer added after a request for more, tagged on the page.
  const added = (events ?? [])
    .filter((e) => e.kind === 'resubmitted')
    .flatMap((e) => {
      const a = (e.detail?.added ?? {}) as { before?: unknown[]; after?: unknown[]; more?: unknown[] }
      return [...(a.before ?? []), ...(a.after ?? []), ...(a.more ?? [])].filter((u): u is string => typeof u === 'string')
    })
  const lastAdded = [...(events ?? [])].reverse().find((e) => e.kind === 'resubmitted') ?? null
  const before = r.before_photo_urls ?? []
  const after = r.after_photo_urls ?? []
  const other = (r.photo_urls ?? []).filter((u) => u && !before.includes(u) && !after.includes(u))
  const hasPhotos = !!(before.length || after.length || other.length)
  const request = readInfoRequest(r.info_request)
  // The installer (a portal contractor too) gets a copy of the certificate and of any request for more.
  const installerCopyTo = hasInstallerRecipient(r.installer_email, r.email) ? r.installer_email : null
  const timeline = buildTimeline({ createdAt: r.created_at, source: r.source, gfEntryId: r.gf_entry_id, customerName: r.name, events: events ?? [], emails })

  return (
    <>
      <BackLink href="/portal/admin/warranties/">Warranties</BackLink>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {r.name}
            <Badge tone={STATUS_TONE[status] ?? 'neutral'}>{statusLabel}</Badge>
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
            'The badges next to the name show its status (To review, Needs more info, Resubmitted, Approved or Doesn’t qualify) and the kind of job, like RV.',
            'The line under the box’s title says when it was registered, and whether it came through the contractor portal or the Pro Hub, or was imported from WordPress.',
            'How to reach the customer, and their order, are in the panel on the right (the Customer button on smaller screens).',
            ...(hasPhotos ? ['“Open photo review” opens the big photo viewer, with Approve and Doesn’t qualify beside the photos.'] : []),
            '“Certificate” opens the warranty certificate in a new tab. Until it’s approved, the customer’s link shows “being reviewed” instead; once it’s marked Doesn’t qualify, “we couldn’t approve it, please call”. One that came in before the review began keeps opening its certificate unless it’s marked Doesn’t qualify.',
            'Saving details here doesn’t email anyone. Approve, Ask for more and Resend certificate do.',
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
        meta={`Registered ${dateTime(r.created_at)}${r.source === 'portal' ? ' through the contractor portal' : r.source === 'pro_hub' ? ' through the Pro Hub' : r.gf_entry_id ? ' · imported from WordPress' : ''}${reviewOn && !underReview ? ' · before the review began' : ''}`}
        helpLabel="this registration"
        help={{
          what: 'Everything about this registration in one place.',
          points: [
            'First the photos, what the customer said and who did the job.',
            'Beside them (under them on a small screen): the review (Approve, Ask for more, or Doesn’t qualify), what we asked for and what they sent back, and the timeline.',
            'Each part saves on its own, with its own button. Staff notes, including why one doesn’t qualify, are at the bottom.',
          ],
        }}
        summary="Customer"
      >
        <div className="grid min-w-0 @4xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0">
            <BoxSection
              flush
              title="Photos"
              meta={r.photo_display_consent ? 'customer allows display' : 'no display consent'}
              help={{
                what: 'The photos the customer sent: Before, After, and other Photos.',
                points: [
                  'Click a photo to see it full screen. Click again, or press Z, to zoom in where you clicked.',
                  'The small photos under each one switch the big one. “Added” marks photos they sent after we asked for more.',
                  '“Customer allows display” means they said we may show their photos on our website and social media.',
                ],
              }}
            >
              <div className={INSET}>
                <ReviewPhotos before={before} after={after} other={other} added={added} />
              </div>
            </BoxSection>

            {lastAdded && (lastAdded.note || added.length > 0) && (
              <BoxSection
                title="What they sent back"
                meta={dateTime(lastAdded.created_at)}
                help="What the customer or installer sent after we asked for more: their note, and the photos they added (tagged “Added” above)."
              >
                {lastAdded.note ? <p className="whitespace-pre-line text-[12.5px] text-adm-text">{lastAdded.note}</p> : <p className="text-[12.5px] text-adm-muted">No note.</p>}
              </BoxSection>
            )}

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
                  underReview
                    ? 'Approve: the job qualifies. It asks you to confirm, then emails the customer their certificate (and the installer a copy).'
                    : 'Approve: the job qualifies. It saves at once. This one came in before the review began, so its certificate was emailed then and nobody is emailed now.',
                  'Ask for more: tick what’s missing, add a note if you like, and send. They get an email with a link to add photos from their phone, and it comes back as Resubmitted. Only for registrations sent since the review began.',
                  'Doesn’t qualify: asks you why, then to confirm. Your reason is saved as a staff note at the bottom of this box. No email goes out.',
                  'You can change your mind later: approve one that doesn’t qualify, or put it back in To review.',
                  'Contractors see the status on their own jobs. They never see the reason.',
                ],
              }}
            >
              <div className={INSET}>
                <ReviewDesk
                  id={r.id}
                  status={status}
                  reviewOn={reviewOn}
                  underReview={underReview}
                  email={r.email}
                  installerCopyTo={installerCopyTo}
                  installerRequestTo={installerCopyTo}
                  request={status === 'flagged' && request ? request : null}
                  approvedLine={approvedLine}
                  notApproved={notApproved}
                  canUndo={canUndo}
                  undoBackTo={undoBackTo}
                  nextHref={nextId ? `/portal/admin/warranties/${nextId}/` : null}
                  startAsking={one(sp.ask) === '1'}
                />
              </div>
            </BoxSection>
            {status === 'flagged' && request && (
              <BoxSection
                title="What we asked for"
                meta={r.info_requested_at ? dateTime(r.info_requested_at) : undefined}
                help="The request for more that’s out now. The customer and installer got it by email with a link to add it. It waits in Needs more info until they send it."
              >
                <div className="grid gap-1.5 text-[12.5px] text-adm-text">
                  {request.items.length > 0 && <p>{request.items.map((k) => infoItem(k).label).join(', ')}</p>}
                  {request.note && <p className="whitespace-pre-line rounded-md bg-adm-ink/[0.04] px-2 py-1.5">{request.note}</p>}
                  {r.reviewed_by_name && <p className="text-[11.5px] text-adm-muted">Asked by {r.reviewed_by_name}</p>}
                </div>
              </BoxSection>
            )}
            <BoxSection
              flush
              title="Timeline"
              help={{
                what: 'Everything that happened to this registration, newest first.',
                points: [
                  'When it came in, who approved it, asked for more or marked it Doesn’t qualify, and what the customer sent back.',
                  'Every email it sent, who to, and whether it went. “Failed” means it didn’t go after several tries.',
                  'Notes about it are in Staff notes, at the bottom of this box.',
                ],
              }}
            >
              {!events && <p className="px-4 pt-2 text-[11.5px] text-adm-muted @lg:px-6">The timeline starts once warranty review is switched on (migration 060). Until then it shows the emails we have on record.</p>}
              <Timeline entries={timeline} />
            </BoxSection>
          </div>
        </div>
        {/* Calls, notes and follow-ups staff logged about it (Curtis Live). */}
        <StaffNotesPanel type="warranty" id={r.id} section />
      </PageBox>
    </>
  )
}
