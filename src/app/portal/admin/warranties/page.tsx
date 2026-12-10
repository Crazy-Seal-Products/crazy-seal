import React from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowRight, ChevronDown, Star } from 'lucide-react'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import {
  CLAIM_STATUSES,
  getClaims,
  getRegistrations,
  getTransfers,
  needsEditedPhotos,
  photosOf,
  queuedAt,
  reviewQueueOf,
  REVIEW_FILTERS,
  shownStatus,
  TRANSFER_STATUSES,
} from '@/lib/portal/admin/warranty'
import { saveClaim, saveClaimDetails, saveTransfer, saveTransferDetails } from '@/lib/portal/admin/warranty-actions'
import { readNotApproved, REVIEW_QUEUES, reviewStatusLabel } from '@/lib/warranty/review-shared'
import { dateShort, dateTime, dayKey, num, pct } from '@/lib/portal/admin/format'
import { one, pageNum, pick, type SearchParams } from '@/lib/portal/admin/params'
import { parsePeriod, periodParams } from '@/lib/portal/admin/ranges'
import { RangeControl } from '@/components/portal/admin/RangeControl'
import {
  Badge,
  CellLink,
  Empty,
  hrefWith,
  InfoTip,
  PageHeader,
  Pagination,
  Panel,
  SearchBox,
  Segmented,
  Stat,
  StatGrid,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Toolbar,
  Tr,
} from '@/components/portal/admin/ui'
import { BUTTON } from '@/components/portal/admin/styles'
import { DetailsForm, ReviewLauncher, StatusNotesForm } from '@/components/portal/admin/warranty-client'

export const metadata: Metadata = { title: 'Warranties' }

const BASE = '/portal/admin/warranties/'
const TABS = [
  { key: 'registrations', label: 'Registrations' },
  { key: 'claims', label: 'Claims' },
  { key: 'transfers', label: 'Transfers' },
] as const
const INSTALL_FILTERS = [
  { key: 'all', label: 'Any installer' },
  { key: 'contractor', label: 'Dealer / contractor' },
  { key: 'diy', label: 'DIY' },
] as const

function classificationTone(v: string | null) {
  if (!v) return 'warn' as const
  if (v === 'Repairs/Non Warranty') return 'bad' as const
  if (v === 'Use For Marketing/Website') return 'gold' as const
  if (v.startsWith('Good')) return 'good' as const
  return 'neutral' as const
}

type Tone = React.ComponentProps<typeof Badge>['tone']
const CLAIM_TONE: Record<string, Tone> = { submitted: 'warn', in_review: 'gold', resolved: 'good', denied: 'bad' }
const TRANSFER_TONE: Record<string, Tone> = { submitted: 'warn', processed: 'good', denied: 'bad' }

/** A registration's review status as a badge, in the admin's words. */
const QUEUE_TONE: Record<string, Tone> = { review: 'warn', info: 'bad', resubmitted: 'gold', approved: 'good', not_approved: 'neutral' }
const QUEUED_WORD: Record<string, string> = { review: 'Registered', info: 'Asked', resubmitted: 'Resubmitted', approved: 'Approved', not_approved: 'Not approved' }

function orderLabel(order: string | null) {
  return order ? `Order #${order.replace(/^#/, '')}` : null
}

/** Label/value pairs in two tight columns; empty values are skipped. */
function Facts({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1 text-[12px]">
      {rows
        .filter(([, v]) => v != null && v !== '')
        .map(([k, v]) => (
          <React.Fragment key={k}>
            <dt className="text-adm-muted">{k}</dt>
            <dd className="min-w-0 truncate text-adm-text">{v}</dd>
          </React.Fragment>
        ))}
    </dl>
  )
}

/**
 * One claim or transfer: a single compact line (status, who, what, photos,
 * date) that opens in place to the full record and its forms. The whole line
 * is the toggle.
 */
function CaseRow({
  status,
  statuses,
  tones,
  title,
  sub,
  summary,
  photos,
  at,
  side,
  children,
}: {
  status: string
  statuses: readonly { key: string; label: string }[]
  tones: Record<string, Tone>
  title: string
  sub: string
  summary: string | null
  photos?: string[]
  at: string
  side: React.ReactNode
  children: React.ReactNode
}) {
  const label = statuses.find((x) => x.key === status)?.label ?? status
  return (
    <details className="group/case border-b border-adm-line-soft last:border-b-0 open:bg-adm-ink/[0.025]">
      <summary className="grid cursor-pointer list-none grid-cols-[5.75rem_minmax(0,1fr)_auto_auto] items-center gap-x-3 px-3 py-2 transition-colors hover:bg-adm-blue-bright/[0.06] @3xl:grid-cols-[5.75rem_minmax(9rem,15rem)_minmax(0,1fr)_4.5rem_4.5rem_auto] [&::-webkit-details-marker]:hidden">
        <span>
          <Badge tone={tones[status] ?? 'neutral'}>{label}</Badge>
        </span>
        <span className="min-w-0">
          <span className="block truncate text-[12.5px] font-semibold text-adm-ink">{title}</span>
          <span className="block truncate text-[11px] text-adm-muted">{sub}</span>
        </span>
        <span className="hidden truncate text-[12px] text-adm-muted @3xl:block">{summary}</span>
        <span className="hidden items-center @3xl:flex">
          {photos?.slice(0, 3).map((src, i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={src} src={src} alt="" loading="lazy" className={`h-6 w-6 rounded-md object-cover ring-2 ring-adm-bg ${i ? '-ml-2' : ''}`} />
          ))}
          {(photos?.length ?? 0) > 3 && <span className="ml-1 text-[11px] text-adm-muted">+{photos!.length - 3}</span>}
        </span>
        <span className="text-right text-[11.5px] tabular-nums text-adm-muted" title={dateTime(at)}>
          {dateShort(at)}
        </span>
        <ChevronDown aria-hidden="true" className="h-4 w-4 text-adm-faint transition-transform group-open/case:rotate-180" />
      </summary>
      <div className="grid gap-4 px-3 pb-3 pt-1 @3xl:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0 space-y-3">{children}</div>
        <div className="space-y-2.5 rounded-lg border border-adm-line bg-adm-input/60 p-3">{side}</div>
      </div>
    </details>
  )
}

export default async function AdminWarrantiesPage({ searchParams }: { searchParams: SearchParams }) {
  await requirePortalAdmin('warranties')
  const sp = await searchParams
  const tab = pick(sp.tab, TABS, 'registrations')
  const q = one(sp.q)
  // A search looks through every registration unless a queue was picked.
  const defaultQueue = q ? 'all' : 'review'
  const queue = pick(sp.queue, REVIEW_QUEUES, defaultQueue)
  const review = pick(sp.review, REVIEW_FILTERS, 'all')
  const install = pick(sp.install, INSTALL_FILTERS, 'all')
  const page = pageNum(sp.page)
  const today = dayKey(new Date())
  // The dates start on Month to date. A registration still waiting (Needs review, Needs more info,
  // Resubmitted) shows whatever the dates, in every tab; the rest by the day the list shows for them
  // (warrantyDates in src/lib/portal/admin/warranty.ts).
  const period = parsePeriod(sp, { today })

  const [data, claims, transfers] = await Promise.all([getRegistrations({ queue, review, install, q, page, period }), getClaims(), getTransfers()])
  const s = data.summary
  const dates = periodParams(period, data.window)
  const openClaims = claims.filter((c) => c.status === 'submitted' || c.status === 'in_review').length
  const openTransfers = transfers.filter((t) => t.status === 'submitted').length
  // Before migration 060 there's no review: every registration is listed, newest first.
  const shownQueue = data.reviewOn ? queue : 'all'
  const params = {
    tab: tab === 'registrations' ? undefined : tab,
    queue: shownQueue === defaultQueue || !data.reviewOn ? undefined : shownQueue,
    review: review === 'all' ? undefined : review,
    install: install === 'all' ? undefined : install,
    q,
    ...dates,
  }
  // The to-dos the tiles count over every date, listed from every date.
  const notClassifiedAll = s.notClassifiedElsewhere > 0 && (
    <CellLink href={hrefWith(BASE, {}, { queue: 'all', review: 'needs_review', range: 'all' })} className="font-medium">
      Show all {num(s.notClassified)}
    </CellLink>
  )
  const editsAll = s.needsEditsElsewhere > 0 && (
    <CellLink href={hrefWith(BASE, {}, { queue: 'all', review: 'needs_edits', range: 'all' })} className="font-medium">
      Show all
    </CellLink>
  )
  // Registrations in this queue matching the same filters and search on other dates (an older approved one searched for).
  const elsewhere = data.elsewhere > 0 && (
    <>
      {num(data.elsewhere)} more from other dates ·{' '}
      <CellLink href={hrefWith(BASE, params, { range: 'all', from: undefined, to: undefined, page: undefined })} className="font-medium">
        Show all
      </CellLink>
    </>
  )
  // Opens one for review, with the queue and dates it was listed in (the review page's arrows walk the same list).
  const reviewHref = (id: string) => hrefWith(`${BASE}${id}/`, {}, { queue: shownQueue === 'all' ? undefined : shownQueue, ...dates })
  const working = data.reviewOn && (shownQueue === 'review' || shownQueue === 'resubmitted' || shownQueue === 'info')

  return (
    <>
      <PageHeader
        title="Warranties"
        description="Warranty registrations from crazyseal.com and the contractor portal, plus claims and transfers. Review each registration: approve it to email the certificate, or ask for more."
        help={{
          what: 'Warranty forms people send us after a roof job. Here you review each one before the customer gets their certificate, and sort the photos for marketing.',
          points: [
            '“Registrations” are warranty sign-ups. The customer gets their certificate only after someone here approves it.',
            'Work the review queue from the left: Needs review first, oldest at the top. Open one, check the photos, then Approve it or Ask for more. One that won’t be approved (a repair, a duplicate, junk) can be marked Not approved.',
            '“Claims” come from people who say the product failed. They ask us to fix it under the warranty.',
            '“Transfers” come from new owners, for example someone who bought the RV or the building. They ask for the warranty in their name.',
            data.reviewOn
              ? 'The dates (Today, Month to date, Year to date or Custom) start on Month to date. Approved and Not approved list the ones approved or marked Not approved on those dates (one from before the review began goes by the day it came in). A registration still waiting (Needs review, Needs more info, Resubmitted) shows whatever the dates, in All too, so nothing waiting is out of sight. Claims and Transfers list every date.'
              : 'The dates (Today, Month to date, Year to date or Custom) pick which registrations are listed, by the day they came in. They start on Month to date. Claims and Transfers list every date.',
            'The tiles at the top count every registration, whatever filters or dates you pick below, except “Came in”, which counts the dates picked. “Show all” under a tile lists those registrations from every date.',
            'The number on the Registrations tab counts the dates picked; Claims and Transfers count every date.',
            'When registrations from other dates match the same queue, filters and search, the list says how many, and “Show all” lists them too.',
          ],
        }}
      >
        <StatGrid>
          <Stat
            hero
            label="Waiting for review"
            value={data.reviewOn ? num(s.waiting) : '—'}
            sub={data.reviewOn ? `${num(s.needsInfo)} waiting on the customer` : 'review not switched on yet'}
            help="Registrations nobody has approved yet: new ones (Needs review) and ones the customer sent more for (Resubmitted). The small line counts the ones we asked for more on, waiting on the customer."
          />
          <Stat label="Came in" value={num(s.received)} help="Registrations sent to us on the dates picked below." />
          <Stat
            label="Not classified"
            value={num(s.notClassified)}
            sub={notClassifiedAll ? <>{num(s.notClassifiedElsewhere)} from other dates · {notClassifiedAll}</> : `of ${num(s.total)} registrations`}
            help="Registrations nobody has sorted for marketing yet (no “Reviews for marketing” value), from every date. “Show all” lists them all; otherwise the small line shows how many registrations there are in all."
          />
          <Stat
            label="Marketing-ready"
            value={num(s.marketing)}
            sub={
              <>
                {num(s.needsEdits)} still need edited photos{editsAll && <> · {editsAll}</>}
              </>
            }
            tone="dealers"
            help="Registrations marked “Use For Marketing/Website”, from every date. The small line counts ones marked for marketing or good photos that have no edited photos yet; “Show all” lists them from every date."
          />
          <Stat
            label="Average rating"
            value={s.avgRating ? `${s.avgRating.toFixed(1)} / 5` : '—'}
            help="The average of the star ratings customers gave, from 1 to 5. Forms with no rating are left out."
          />
          <Stat
            label="Open claims · transfers"
            value={`${num(openClaims)} · ${num(openTransfers)}`}
            sub={`${num(claims.length)} claims · ${num(transfers.length)} transfers · ${pct(s.contractorShare)} installed by a pro`}
            tone="info"
            help="First, claims that are Submitted or In review. Then, transfers that are still Submitted. These still need someone to act. The small line also shows the share of registrations a dealer or contractor installed."
          />
        </StatGrid>
        <Toolbar>
          <Segmented
            options={TABS.map((t) => ({ ...t, count: t.key === 'claims' ? claims.length : t.key === 'transfers' ? transfers.length : s.received }))}
            value={tab}
            param="tab"
            base={BASE}
            params={dates}
          />
        </Toolbar>
      </PageHeader>

      {tab === 'registrations' && (
        <>
          {!data.reviewOn && (
            <p className="mb-2 rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-[12.5px] text-adm-text">
              <strong className="text-adm-ink">Warranty review isn’t switched on yet.</strong> Until migration 060 is applied, customers get their certificate as soon as they register, as
              before, and there’s nothing to approve here.
            </p>
          )}
          {data.reviewOn && (
            <Toolbar className="mb-2">
              <Segmented options={REVIEW_QUEUES.map((x) => ({ key: x.key, label: x.label, count: data.queueCounts[x.key] }))} value={shownQueue} param="queue" base={BASE} params={params} />
              <InfoTip
                label="the review queue"
                help={{
                  what: 'Where each registration is in the review. Work them from left to right.',
                  points: [
                    'Needs review: new. Nobody has approved it yet, and the customer hasn’t got a certificate. Oldest first.',
                    'Needs more info: we asked the customer for more photos or details. It waits here until they send them.',
                    'Resubmitted: the customer sent what we asked for. Review it again.',
                    'Approved: the customer has their certificate. Registrations from before the review began are here too.',
                    'Not approved: we won’t approve it (a repair, a duplicate, junk). No email goes out: the sales rep tells the customer. It stays here, out of the queue, and can still be approved later.',
                    'Needs review, Needs more info and Resubmitted list every date, whatever dates you pick. Approved and Not approved list the ones approved or marked Not approved on the dates picked (one from before the review began goes by the day it came in). All lists both: everything still waiting, plus the rest on the dates picked.',
                  ],
                }}
              />
              {working && data.firstId && (
                <Link href={reviewHref(data.firstId)} className={BUTTON.gold}>
                  Start reviewing
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              )}
            </Toolbar>
          )}
          <Toolbar className="mb-2">
            <Segmented options={REVIEW_FILTERS.map((f) => ({ ...f, count: data.reviewCounts[f.key] }))} value={review} param="review" base={BASE} params={params} />
            <Segmented options={INSTALL_FILTERS} value={install} param="install" base={BASE} params={params} />
            <InfoTip
              label="these filters"
              help={{
                what: 'Narrow the list down. These work inside the queue you picked above.',
                points: [
                  '“Not classified”: nobody has sorted it for marketing yet. “Classified”: already sorted.',
                  '“Needs edited photos”: marked for marketing or good photos, but no edited photos are uploaded yet.',
                  '“Marketing-ready”: marked “Use For Marketing/Website”.',
                  '“DIY” (do it yourself) also shows forms that don’t say who did the job.',
                  'A search looks through every queue unless you pick one. It always finds one still waiting, whatever the dates; approved and Not approved ones it finds on the dates picked, and “Show all” finds the rest.',
                ],
              }}
            />
            <RangeControl
              value={period.key}
              window={data.window}
              today={today}
              min={data.firstDay}
              base={BASE}
              params={params}
              help={{
                what: data.reviewOn
                  ? 'Pick which days to list: for Approved and Not approved, the day it was approved or marked Not approved (one from before the review began, the day it came in).'
                  : 'Pick which days to list, by the day the registrations came in.',
                points: [
                  'Today: today so far.',
                  'Month to date: from the 1st of this month to today.',
                  'Year to date: from January 1 to today.',
                  'Custom: any dates you like. Pick them on the calendar, or type them, then press Apply.',
                  'The “Came in” tile counts the registrations that came in on these dates.',
                  ...(data.reviewOn ? ['A registration still waiting (Needs review, Needs more info, Resubmitted) shows whatever the dates, in All too, so nothing waiting is hidden.'] : []),
                ],
              }}
            />
            <SearchBox base={BASE} params={params} value={q} placeholder="Name, email, order #, installer…" />
          </Toolbar>
          <Panel
            title={`${num(data.total)} registrations`}
            meta={
              data.pages > 1 || elsewhere || (data.everyDate && data.reviewOn) ? (
                <>
                  {data.everyDate && data.reviewOn && 'every date'}
                  {data.everyDate && data.reviewOn && data.pages > 1 && ' · '}
                  {data.pages > 1 && `page ${page} of ${data.pages}`}
                  {data.pages > 1 && elsewhere && ' · '}
                  {elsewhere}
                </>
              ) : undefined
            }
            actions={
              <>
                <ReviewLauncher registrations={data.rows}>Sort photos on this page</ReviewLauncher>
                {data.rows.length > 0 && (
                  <InfoTip
                    label="Sort photos on this page"
                    help={{
                      what: 'Opens a big photo viewer for the registrations on this page, one at a time, to sort them for marketing.',
                      points: [
                        'Press 1 to 6, or click a choice, to sort one for marketing. It saves and moves to the next one.',
                        'Sorting never approves a warranty or emails anyone. Open a registration to approve it.',
                        'Click the star on a photo to mark it a favorite for the designer to edit.',
                      ],
                    }}
                  />
                )}
              </>
            }
            help={
              working
                ? 'The registrations in this queue, oldest first, so nobody waits longest. Click a name to open it and review it.'
                : shownQueue === 'all' && data.reviewOn
                  ? 'The registrations that match your filters, newest first: every one still waiting, whatever the dates, and the rest on the dates picked. Click a name to open it.'
                  : 'The registrations that match your filters, in the dates picked, newest first. Click a name to open it.'
            }
          >
            {data.rows.length ? (
              <Table>
                <THead>
                  <Th className="hidden @md:table-cell" help="When it came in, or for the other queues when it got there: when we asked for more, when they resubmitted, or when it was approved.">
                    Date
                  </Th>
                  <Th>Customer</Th>
                  <Th className="hidden @5xl:table-cell">Order</Th>
                  <Th className="hidden @3xl:table-cell" help="“Pro” means a dealer or contractor did the job; their name is next to it. “DIY” (do it yourself) means the customer did it.">
                    Installed by
                  </Th>
                  <Th className="hidden @6xl:table-cell">Rating</Th>
                  <Th className="hidden @5xl:table-cell" align="right" help="How many photos the customer sent. Edited photos are not counted.">
                    Photos
                  </Th>
                  <Th
                    className="hidden @2xl:table-cell"
                    help={{
                      what: 'How we sorted this registration for marketing.',
                      points: [
                        'Gold: use it for marketing. Blue: good photos or a good review. Grey: checked, but we won’t use it.',
                        'Red: a repair, or not a warranty job. Amber “Not classified”: not sorted yet.',
                        'A plain tag shows the kind of job, like RV. “Needs edits” means no edited photos are uploaded yet.',
                      ],
                    }}
                  >
                    Marketing
                  </Th>
                  <Th
                    help={{
                      what: 'Where the registration is in the review. Contractors see it too, in their own words.',
                      points: [
                        'Needs review: new, not approved yet.',
                        'Needs more info: we asked the customer for more. Waiting on them.',
                        'Resubmitted: they sent it. Review it again.',
                        'Approved: the certificate has been emailed.',
                      ],
                    }}
                  >
                    Status
                  </Th>
                </THead>
                <TBody>
                  {data.rows.map((r) => {
                    const queueKey = reviewQueueOf(r, data.reviewOn)
                    const at = queuedAt(r, data.reviewOn)
                    return (
                      <Tr key={r.id}>
                        <Td muted title={`${QUEUED_WORD[queueKey]} ${dateTime(at)}`} className="hidden @md:table-cell">
                          {dateShort(at)}
                        </Td>
                        <Td className="max-w-[9rem] @sm:max-w-[12rem] @md:max-w-[10rem] @lg:max-w-[15rem]">
                          <CellLink href={reviewHref(r.id)} className="block truncate">
                            {r.name || r.email}
                          </CellLink>
                          <span className="block truncate text-[11px] text-adm-muted">
                            {/* Narrow panels hide the Date column: the date leads this line instead. */}
                            <span className="@md:hidden" title={dateTime(at)}>
                              {dateShort(at)} ·{' '}
                            </span>
                            {r.email}
                            {r.source === 'pro_hub' && ' · via Pro Hub'}
                            {r.source === 'portal' && ' · via the contractor portal'}
                            {r.gf_entry_id ? ' · WordPress import' : ''}
                          </span>
                        </Td>
                        <Td muted className="hidden @5xl:table-cell">
                          {r.order_number ? `#${r.order_number.replace(/^#/, '')}` : '—'}
                        </Td>
                        <Td className="hidden max-w-[12rem] truncate @3xl:table-cell">
                          {r.install_type === 'contractor' ? (
                            <span>
                              <Badge tone="info">Pro</Badge> <span className="text-adm-muted">{r.installer_name ?? ''}</span>
                            </span>
                          ) : r.install_type === 'diy' ? (
                            <span className="text-adm-muted">DIY</span>
                          ) : (
                            <span className="text-adm-faint">—</span>
                          )}
                        </Td>
                        <Td className="hidden @6xl:table-cell">
                          {r.rating ? (
                            <span className="inline-flex items-center gap-0.5 text-adm-gold-text" aria-label={`${r.rating} out of 5`}>
                              <Star className="h-3 w-3 fill-current" />
                              {r.rating}
                            </span>
                          ) : (
                            <span className="text-adm-faint">—</span>
                          )}
                        </Td>
                        <Td align="right" muted className="hidden @5xl:table-cell">
                          {photosOf(r).length || '—'}
                        </Td>
                        <Td className="hidden @2xl:table-cell">
                          <span className="flex flex-wrap gap-1">
                            <Badge tone={classificationTone(r.reviews_for_marketing)}>{r.reviews_for_marketing ?? 'Not classified'}</Badge>
                            {r.image_type && <Badge tone="neutral" dot={false}>{r.image_type}</Badge>}
                            {needsEditedPhotos(r) && <Badge tone="warn" dot={false}>Needs edits</Badge>}
                          </span>
                        </Td>
                        <Td>
                          <Badge tone={QUEUE_TONE[queueKey] ?? 'neutral'}>{data.reviewOn ? reviewStatusLabel(shownStatus(r, true)) : 'Certificate sent'}</Badge>
                          {queueKey === 'not_approved' && readNotApproved(r.not_approved_reason)?.label && (
                            <span className="mt-0.5 block max-w-[10rem] truncate text-[11px] text-adm-muted">{readNotApproved(r.not_approved_reason)!.label}</span>
                          )}
                        </Td>
                      </Tr>
                    )
                  })}
                </TBody>
              </Table>
            ) : (
              <Empty>
                {working && !q && review === 'all' && install === 'all' ? (
                  shownQueue === 'review' && data.queueCounts.resubmitted > 0 ? (
                    <>
                      Nothing new to review.{' '}
                      <Link href={hrefWith(BASE, dates, { queue: 'resubmitted' })} className="font-semibold text-adm-blue-bright hover:underline">
                        {num(data.queueCounts.resubmitted)} resubmitted {data.queueCounts.resubmitted === 1 ? 'is' : 'are'} waiting
                      </Link>
                      .
                    </>
                  ) : (
                    'Nothing waiting here. Nice work.'
                  )
                ) : (
                  <>
                    No registrations match{elsewhere ? ' in these dates' : ''}.{elsewhere && <> {elsewhere}</>}
                  </>
                )}
              </Empty>
            )}
            <Pagination page={page} pages={data.pages} total={data.total} base={BASE} params={params} noun="registrations" />
          </Panel>
        </>
      )}

      {tab === 'claims' && (
        <Panel
          title={`${num(claims.length)} warranty claims`}
          helpLabel="warranty claims"
          help={{
            what: 'People who say the product failed and ask us to fix it under the warranty. Click a row to see the details and photos.',
            points: [
              'When you change the status to In review, Resolved or Denied and save, the customer gets a short email about it.',
              'Resolution notes are only for staff. They are never emailed.',
              '“Edit details” fixes their contact details, order number or what failed. It doesn’t email anyone.',
            ],
          }}
          meta={`${num(openClaims)} open`}
          tone="dealers"
        >
          {claims.length ? (
            <div>
              {claims.map((c) => {
                const photos = c.photo_urls?.filter(Boolean) ?? []
                return (
                  <CaseRow
                    key={c.id}
                    status={c.status}
                    statuses={CLAIM_STATUSES}
                    tones={CLAIM_TONE}
                    title={c.name}
                    sub={[c.email, orderLabel(c.order_number)].filter(Boolean).join(' · ')}
                    summary={c.failure_description}
                    photos={photos}
                    at={c.created_at}
                    side={
                      <>
                        <StatusNotesForm
                          action={saveClaim.bind(null, c.id)}
                          status={c.status}
                          statuses={CLAIM_STATUSES}
                          notes={c.resolution_notes}
                          notesName="resolution_notes"
                          notesLabel="Resolution notes"
                          saveHelp="Saves the status and notes. If you changed the status to In review, Resolved or Denied, the customer gets a short email about it. The notes are never sent."
                        />
                        <DetailsForm
                          className="border-t border-adm-line-soft pt-2.5"
                          action={saveClaimDetails.bind(null, c.id)}
                          fields={[
                            { name: 'name', label: 'Name', value: c.name, required: true },
                            { name: 'email', label: 'Email', value: c.email, type: 'email', required: true },
                            { name: 'phone', label: 'Phone', value: c.phone, type: 'tel' },
                            { name: 'order_number', label: 'Order number', value: c.order_number },
                            { name: 'failure_description', label: 'What failed', value: c.failure_description, multiline: true },
                          ]}
                        />
                      </>
                    }
                  >
                    <Facts
                      rows={[
                        ['Email', <a key="e" href={`mailto:${c.email}`} className="text-adm-blue-bright hover:underline">{c.email}</a>],
                        ['Phone', c.phone ? <a key="p" href={`tel:${c.phone}`} className="text-adm-blue-bright hover:underline">{c.phone}</a> : null],
                        ['Order', orderLabel(c.order_number)],
                        ['Submitted', dateTime(c.created_at)],
                      ]}
                    />
                    {c.failure_description && (
                      <div>
                        <p className="mb-1 text-[11px] font-medium text-adm-muted">What failed</p>
                        <p className="whitespace-pre-line text-[12.5px] leading-relaxed text-adm-text">{c.failure_description}</p>
                      </div>
                    )}
                    {photos.length > 0 && (
                      <div>
                        <p className="mb-1.5 text-[11px] font-medium text-adm-muted">Photos · {photos.length}</p>
                        <div className="flex flex-wrap gap-2">
                          {photos.map((src) => (
                            <a
                              key={src}
                              href={src}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="group/ph block h-24 w-24 overflow-hidden rounded-lg ring-1 ring-inset ring-adm-line transition hover:ring-adm-blue-bright"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={src} alt="" loading="lazy" className="h-full w-full object-cover transition duration-300 group-hover/ph:scale-105" />
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                  </CaseRow>
                )
              })}
            </div>
          ) : (
            <Empty>No claims yet.</Empty>
          )}
        </Panel>
      )}

      {tab === 'transfers' && (
        <Panel
          title={`${num(transfers.length)} warranty transfers`}
          helpLabel="warranty transfers"
          help={{
            what: 'New owners who ask for the warranty to be put in their name. Click a row to see the details.',
            points: [
              'Set the status to Processed when the transfer is done, or Denied if not. Then click Save.',
              'Transfer notes start with anything the new owner wrote on the form. Saving doesn’t email anyone.',
            ],
          }}
          meta={`${num(openTransfers)} waiting`}
          tone="info"
        >
          {transfers.length ? (
            <div>
              {transfers.map((t) => (
                <CaseRow
                  key={t.id}
                  status={t.status}
                  statuses={TRANSFER_STATUSES}
                  tones={TRANSFER_TONE}
                  title={t.new_owner_name}
                  sub={[t.new_owner_email, orderLabel(t.order_number)].filter(Boolean).join(' · ')}
                  summary={t.original_owner_email ? `From ${t.original_owner_email}` : 'Original owner not given'}
                  at={t.created_at}
                  side={
                    <>
                      <StatusNotesForm
                        action={saveTransfer.bind(null, t.id)}
                        status={t.status}
                        statuses={TRANSFER_STATUSES}
                        notes={t.transfer_notes}
                        notesName="transfer_notes"
                        notesLabel="Transfer notes"
                        saveHelp="Saves the status and notes. No email is sent."
                      />
                      <DetailsForm
                        className="border-t border-adm-line-soft pt-2.5"
                        action={saveTransferDetails.bind(null, t.id)}
                        fields={[
                          { name: 'new_owner_name', label: 'New owner name', value: t.new_owner_name, required: true },
                          { name: 'new_owner_email', label: 'New owner email', value: t.new_owner_email, type: 'email', required: true },
                          { name: 'new_owner_phone', label: 'New owner phone', value: t.new_owner_phone, type: 'tel' },
                          { name: 'original_owner_email', label: 'Original owner email', value: t.original_owner_email, type: 'email' },
                          { name: 'order_number', label: 'Order number', value: t.order_number },
                        ]}
                      />
                    </>
                  }
                >
                  <Facts
                    rows={[
                      ['New owner', t.new_owner_name],
                      ['Email', <a key="e" href={`mailto:${t.new_owner_email}`} className="text-adm-blue-bright hover:underline">{t.new_owner_email}</a>],
                      ['Phone', t.new_owner_phone ? <a key="p" href={`tel:${t.new_owner_phone}`} className="text-adm-blue-bright hover:underline">{t.new_owner_phone}</a> : null],
                      ['Original owner', t.original_owner_email],
                      ['Order', orderLabel(t.order_number)],
                      ['Submitted', dateTime(t.created_at)],
                    ]}
                  />
                </CaseRow>
              ))}
            </div>
          ) : (
            <Empty>No transfers yet.</Empty>
          )}
        </Panel>
      )}
    </>
  )
}
