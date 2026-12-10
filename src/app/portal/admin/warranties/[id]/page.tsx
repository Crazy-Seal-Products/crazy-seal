import type { ReactNode } from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronLeft, ChevronRight, Star } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { getRegistration, needsEditedPhotos, queuePosition, reviewQueueOf, shownStatus } from '@/lib/portal/admin/warranty'
import { saveInstaller, saveRegistrationDetails, updateEditedPhotos } from '@/lib/portal/admin/warranty-actions'
import { EditedPhotos } from '@/components/portal/admin/EditedPhotos'
import { customerName } from '@/lib/portal/admin/sales'
import { certificateUrl } from '@/lib/warranty/certificate'
import { hasInstallerRecipient } from '@/lib/email/warranty'
import { ORDER_CHECK_LABEL, recordedOrderCheck } from '@/lib/warranty/order-check'
import { CERTIFICATE_TOPICS, latestApproval, readInfoRequest, registrationEmails, reviewEvents, reviewIsOn, undoBlocker } from '@/lib/warranty/review'
import { IN_REVIEW, infoItem, isReviewStatus, readNotApproved, REVIEW_QUEUES, REVIEW_STATUS_LABEL, reviewStatusLabel } from '@/lib/warranty/review-shared'
import { dateTime, dayKey, money0, num } from '@/lib/portal/admin/format'
import { one, pick, type SearchParams } from '@/lib/portal/admin/params'
import { parsePeriod } from '@/lib/portal/admin/ranges'
import { BackLink, Badge, CellLink, ExternalButton, HelpLabel, hrefWith, KV, PageHeader, Panel } from '@/components/portal/admin/ui'
import { BUTTON } from '@/components/portal/admin/styles'
import { DetailsForm, InstallerForm, ReviewLauncher } from '@/components/portal/admin/warranty-client'
import { NoteBox, ReviewDesk, ReviewPhotos } from '@/components/portal/admin/warranty-review'
import { buildTimeline, Timeline } from '@/components/portal/admin/warranty-timeline'

type Params = Promise<{ id: string }>

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const found = await getRegistration((await params).id)
  return { title: found ? `Warranty · ${found.reg.name}` : 'Warranty' }
}

const STATUS_TONE: Record<string, 'warn' | 'bad' | 'gold' | 'good' | 'neutral'> = { review: 'warn', info: 'bad', resubmitted: 'gold', approved: 'good', not_approved: 'neutral' }

/**
 * One warranty registration, laid out for reviewing it (the 2026-12-08 meeting): the before and
 * after photos large, what the customer said and the job's order, the classification, then Approve
 * (which emails the certificate) or Ask for more, or Not approved (no email: the sales rep tells
 * the customer). The arrows and "Next in queue" walk the queue it
 * was opened from, oldest first; the timeline shows everything that has happened to it.
 */
export default async function AdminWarrantyPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  await requirePortalAdmin('warranties')
  const id = (await params).id
  const found = await getRegistration(id)
  if (!found) notFound()
  const sp = await searchParams
  const { reg: r, order, customer } = found
  const reviewOn = await reviewIsOn()
  const ownQueue = reviewQueueOf(r, reviewOn)
  const queue = reviewOn ? pick(sp.queue, REVIEW_QUEUES, ownQueue) : 'all'
  const queueLabel = REVIEW_QUEUES.find((x) => x.key === queue)?.label ?? 'All'
  // The dates the list was on (Approved on Month to date, say): the arrows walk the same registrations,
  // and every link back keeps them. None: every date.
  const dateQs = { range: one(sp.range), from: one(sp.from), to: one(sp.to) }
  const period = dateQs.range ? parsePeriod(sp, { today: dayKey(new Date()) }) : undefined
  const [orderCheck, position, events, emails] = await Promise.all([
    recordedOrderCheck(r.id),
    queuePosition(r.id, queue, r, period),
    reviewEvents(r.id),
    registrationEmails(r.id),
  ])
  const BASE = '/portal/admin/warranties/'
  const href = (target: string | null, inQueue: string = queue) => (target ? hrefWith(`${BASE}${target}/`, {}, { queue: inQueue === 'all' ? undefined : inQueue, ...dateQs }) : null)
  // Opened with no dates (from an email or a customer's page), the arrows walk every date: the back link lists every date too.
  const listHref = hrefWith(BASE, {}, { queue: queue === 'review' || !reviewOn ? undefined : queue, ...dateQs, range: dateQs.range ?? 'all' })
  // When this one has just left the queue (approved, say), "next" is the queue's first. At the end of
  // Needs review it carries on into Resubmitted (and the other way), the two that wait on a reviewer.
  let nextHref = href(position.nextId)
  let nextLabel: string | null = null
  if (!nextHref && (queue === 'review' || queue === 'resubmitted')) {
    const other = queue === 'review' ? 'resubmitted' : 'review'
    const there = await queuePosition(r.id, other, r, period)
    if (there.nextId) {
      nextHref = href(there.nextId, other)
      nextLabel = `Next: ${REVIEW_QUEUES.find((x) => x.key === other)?.label}`
    }
  }
  const prevHref = href(position.prevId)

  const status = shownStatus(r, reviewOn)
  // The approval, and whether it can still be taken back (only while nobody has the certificate).
  const approval = events ? latestApproval(events) : null
  const canUndo = reviewOn && !!r.review_required && status === 'approved' && !(await undoBlocker(r, events, emails))
  // Undo puts it back where it was approved from (undoApproval): Not approved stays Not approved.
  const approvedFrom = approval?.detail?.from
  const undoBackTo = REVIEW_STATUS_LABEL[isReviewStatus(approvedFrom) && approvedFrom !== 'approved' ? approvedFrom : 'submitted']
  // How the customer's certificate is doing: the newest email that carried it to them.
  const approvedAt = approval ? Date.parse(approval.created_at) : r.approved_at ? Date.parse(r.approved_at) : 0
  const certificateEmails = emails.filter((e) => CERTIFICATE_TOPICS.has(e.topic) && e.to.toLowerCase().includes(r.email.toLowerCase()) && Date.parse(e.at) >= approvedAt)
  const lastSent = certificateEmails.filter((e) => e.status === 'sent').at(-1)
  const anyWaiting = certificateEmails.some((e) => e.status === 'pending' || e.status === 'sending')
  const allFailed = certificateEmails.length > 0 && certificateEmails.every((e) => e.status === 'dead' || e.status === 'dismissed')
  const reviewer = approval?.actor_name ?? r.reviewed_by_name
  const approvedLine =
    r.review_required && status === 'approved'
      ? `Approved ${dateTime(approval?.created_at ?? r.approved_at)}${reviewer ? ` by ${reviewer}` : ''}. ${
          lastSent ? `Certificate emailed ${dateTime(lastSent.sentAt ?? lastSent.at)}.` : anyWaiting ? 'The certificate email is on its way.' : allFailed ? 'The certificate email failed: resend it.' : 'Certificate emailed.'
        }`
      : null
  // Not approved: when, by whom and why, and where "Put back" returns it (where it was before).
  const lastNo = [...(events ?? [])].reverse().find((e) => e.kind === 'not_approved') ?? null
  const noWhy = readNotApproved(r.not_approved_reason)
  const noFrom = lastNo?.detail?.from
  const noBy = lastNo?.actor_name ?? r.reviewed_by_name
  const notApproved =
    r.review_required && r.status === 'not_approved'
      ? {
          line: `Not approved ${dateTime(lastNo?.created_at ?? r.not_approved_at)}${noBy ? ` by ${noBy}` : ''}.`,
          reason: noWhy?.label ?? null,
          note: noWhy?.note ?? null,
          backTo: REVIEW_STATUS_LABEL[typeof noFrom === 'string' && (IN_REVIEW as string[]).includes(noFrom) ? (noFrom as (typeof IN_REVIEW)[number]) : 'submitted'],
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
  const installerRequestTo = installerCopyTo
  const timeline = buildTimeline({ createdAt: r.created_at, source: r.source, gfEntryId: r.gf_entry_id, customerName: r.name, events: events ?? [], emails })

  return (
    <>
      <BackLink href={listHref}>Warranties{reviewOn && queue !== 'all' ? ` · ${queueLabel}` : ''}</BackLink>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {r.name}
            <Badge tone={STATUS_TONE[ownQueue] ?? 'neutral'}>{reviewOn ? reviewStatusLabel(status) : 'Certificate sent'}</Badge>
            {r.image_type && (
              <Badge tone="neutral" dot={false}>
                {r.image_type}
              </Badge>
            )}
            {r.reviews_for_marketing && <Badge tone="gold">{r.reviews_for_marketing}</Badge>}
          </span>
        }
        description={`Registered ${dateTime(r.created_at)}${r.source === 'portal' ? ' through the contractor portal' : r.source === 'pro_hub' ? ' through the Pro Hub' : r.gf_entry_id ? ' · imported from WordPress' : ''}${r.order_number ? ` · order #${r.order_number.replace(/^#/, '')}` : ''}`}
        helpLabel="this warranty"
        help={{
          what: 'One warranty sign-up, laid out for reviewing it: the photos, what the customer said, the order, and the review.',
          points: [
            'Look at the before and after photos. Click one to see it full screen and zoom in.',
            'Pick the image type and review type, then click Approve (the customer gets their certificate by email) or Ask for more (they get an email asking for what’s missing).',
            'One we won’t approve (a repair, a duplicate, junk): click Not approved and pick why. No email goes out, so let the customer know yourself.',
            '“Next in queue” opens the next one waiting, so you can work through the list. The ? next to it lists the keyboard shortcuts.',
            '“Certificate” opens the customer’s certificate in a new tab. Until it’s approved, the customer’s link shows “being reviewed” instead (or, once it’s Not approved, “we couldn’t approve it, please call”).',
            'The timeline shows everything that happened to it, every email, and staff’s internal notes.',
          ],
        }}
        actions={
          <>
            {reviewOn && queue !== 'all' && position.total > 0 && (
              <span className="inline-flex items-center gap-1">
                {prevHref ? (
                  <Link href={prevHref} className={BUTTON.default} aria-label="Previous in the queue">
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </Link>
                ) : (
                  <span className={`${BUTTON.default} opacity-40`} aria-hidden="true">
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </span>
                )}
                <span className="px-1 text-[12px] tabular-nums text-adm-muted">
                  {position.index >= 0 ? `${num(position.index + 1)} of ${num(position.total)}` : `${num(position.total)} waiting`} · {queueLabel}
                </span>
                {nextHref ? (
                  <Link href={nextHref} className={BUTTON.default} aria-label="Next in the queue">
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Link>
                ) : (
                  <span className={`${BUTTON.default} opacity-40`} aria-hidden="true">
                    <ChevronRight className="h-3.5 w-3.5" />
                  </span>
                )}
              </span>
            )}
            <ExternalButton href={certificateUrl(r.id)}>Certificate</ExternalButton>
          </>
        }
      />

      {/*
        Phone and tablet: the photos first, then the review, then the details. A wide screen puts the
        review beside the photos. The column wrappers are display:contents below xl, so the four groups
        are ordered on their own there.
      */}
      <div className="flex flex-col gap-2 xl:grid xl:grid-cols-[minmax(0,1fr)_380px] xl:items-start">
        <div className="contents xl:grid xl:min-w-0 xl:content-start xl:gap-2">
          <div className="order-1 grid min-w-0 content-start gap-2 xl:order-none">
            <Panel
              title="Before and after"
              meta={`${num(before.length + after.length + other.length)} photos · ${r.photo_display_consent ? 'customer allows display' : 'no display consent'}`}
              tone="sales"
              actions={hasPhotos ? <ReviewLauncher registrations={[r]} className="h-7">Favorites</ReviewLauncher> : undefined}
              help={{
                what: 'The photos the customer sent, before and after side by side.',
                points: [
                  'Click a photo to see it full screen. Click again, or press Z, to zoom in where you clicked.',
                  'The small photos under each one switch the big one. “Added” marks photos they sent after we asked for more.',
                  '“Favorites” opens the photo sorter, where a star marks a photo for the designer to edit.',
                  '“Customer allows display” means they said we may show their photos on our website and social media.',
                ],
              }}
            >
              <ReviewPhotos before={before} after={after} other={other} added={added} favorites={r.favorite_photo_urls ?? []} />
            </Panel>

            {lastAdded && (lastAdded.note || added.length > 0) && (
              <Panel title="What they sent back" tone="dealers" meta={dateTime(lastAdded.created_at)} help="What the customer or installer sent after we asked for more: their note, and the photos they added (tagged “Added” above).">
                <div className="grid gap-1.5 px-3 py-2.5 text-[12.5px] text-adm-text">
                  {lastAdded.note ? <p className="whitespace-pre-line">{lastAdded.note}</p> : <p className="text-adm-muted">No note.</p>}
                </div>
              </Panel>
            )}
          </div>
          <div className="order-3 grid min-w-0 content-start gap-2 xl:order-none">
            <Panel
              title="What they said"
              help="What the customer wrote on the form: a star rating from 1 to 5, job details, and how it went. “Installer notes” are their notes about the person who did the job."
            >
              <KV
                rows={[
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
            </Panel>

            {hasPhotos && (
              <Panel
                title="Edited photos"
                meta={needsEditedPhotos(r) ? 'marked for edits · none uploaded yet' : 'designer finals for marketing'}
                tone="dealers"
                help={{
                  what: 'The designer’s finished, touched-up photos, for marketing. The customer’s own photos stay as they are.',
                  points: ['“Favorites to edit” are the photos starred in the photo sorter.', 'Drop files in the box, or click it, to upload. They save straight away.', 'The X on an edited photo removes it at once.'],
                }}
              >
                <EditedPhotos urls={r.edited_photo_urls ?? []} favorites={r.favorite_photo_urls ?? []} save={updateEditedPhotos.bind(null, r.id)} />
              </Panel>
            )}

            <Panel title="Installation" help="Who did the job: the customer (DIY, do it yourself) or a dealer or contractor, and how to reach them. Fix anything here, then click “Save installer”.">
              <InstallerForm
                action={saveInstaller.bind(null, r.id)}
                initial={{ install_type: r.install_type, installer_name: r.installer_name, installer_phone: r.installer_phone, installer_email: r.installer_email }}
              />
            </Panel>
          </div>
        </div>
        <div className="contents xl:grid xl:min-w-0 xl:content-start xl:gap-2">
          <div className="order-2 grid min-w-0 content-start gap-2 xl:order-none">
            <Panel
              title="Review"
              tone="dealers"
              meta={reviewOn ? reviewStatusLabel(status) : undefined}
              help={{
                what: 'Your review of this warranty, in the order we do it.',
                points: [
                  'Image type: the kind of job, like RV.',
                  'Review type: what we can use for marketing (good photos, good review, use for website…). Press 1 to 6 to pick one.',
                  'Approve: emails the customer their certificate, and the installer (or the contractor who filed it) a copy. Your choices above are saved with it.',
                  'Ask for more: tick what’s missing, add a note if you like, and send. They get an email with a link to add photos from their phone, and it comes back as Resubmitted. While it waits, “Send the same request again” re-sends that email.',
                  'Not approved: for one we won’t approve (a repair, a duplicate, junk). Pick why. No email goes out: let the customer know yourself. It moves to the Not approved tab and can still be approved later. While it’s there, a contractor can’t file another registration for the same project: to let them send more, use Ask for more instead.',
                  'Save review: saves the image type and review type only. It never approves or emails anyone.',
                ],
              }}
            >
              <ReviewDesk
                id={r.id}
                status={status}
                reviewOn={reviewOn}
                reviewRequired={!!r.review_required}
                email={r.email}
                installerCopyTo={installerCopyTo}
                installerRequestTo={installerRequestTo}
                classification={{ image_type: r.image_type, reviews_for_marketing: r.reviews_for_marketing, lucid_link: r.lucid_link }}
                request={r.status === 'flagged' && request ? request : null}
                approvedLine={approvedLine}
                notApproved={notApproved}
                canUndo={canUndo}
                undoBackTo={undoBackTo}
                nextHref={nextHref}
                nextLabel={nextLabel}
                prevHref={prevHref}
              />
            </Panel>
            {r.status === 'flagged' && request && (
              <Panel title="What we asked for" tone="info" meta={r.info_requested_at ? dateTime(r.info_requested_at) : undefined} help="The request for more that’s out now. The customer and installer got it by email with a link to add it. It waits in Needs more info until they send it.">
                <div className="grid gap-1.5 px-3 py-2.5 text-[12.5px] text-adm-text">
                  {request.items.length > 0 && <p>{request.items.map((k) => infoItem(k).label).join(', ')}</p>}
                  {request.note && <p className="whitespace-pre-line rounded-md bg-adm-ink/[0.04] px-2 py-1.5">{request.note}</p>}
                  {r.reviewed_by_name && <p className="text-[11.5px] text-adm-muted">Asked by {r.reviewed_by_name}</p>}
                </div>
              </Panel>
            )}
          </div>
          <div className="order-4 grid min-w-0 content-start gap-2 xl:order-none">
            <Panel title="Customer and order" tone="info" help="Who sent the form, how to reach them, and the order it’s for. “Edit details” fixes their contact details, order number or what they wrote. It doesn’t email anyone.">
              <KV
                rows={[
                  ['Email', <a key="e" href={`mailto:${r.email}`} className="text-adm-blue-bright hover:underline">{r.email}</a>],
                  ['Phone', r.phone ? <a key="p" href={`tel:${r.phone}`} className="text-adm-blue-bright hover:underline">{r.phone}</a> : '—'],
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
              <DetailsForm
                action={saveRegistrationDetails.bind(null, r.id)}
                className="border-t border-adm-line-soft px-3 py-2"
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
            </Panel>

            <Panel
              title="Timeline and internal notes"
              help={{
                what: 'Everything that happened to this registration, newest first.',
                points: [
                  'When it came in, who approved it or asked for more and what for, and what the customer sent back.',
                  'Every email it sent, who to, and whether it went. “Failed” means it didn’t go after several tries.',
                  'Internal notes are for staff only. Customers never see them.',
                ],
              }}
            >
              <NoteBox id={r.id} disabled={!events} />
              {!events && <p className="px-3 pt-2 text-[11.5px] text-adm-muted">The timeline starts once warranty review is switched on (migration 060). Until then it shows the emails we have on record.</p>}
              <Timeline entries={timeline} />
            </Panel>
          </div>
        </div>
      </div>
    </>
  )
}
